import { PASS_DAYS, PASS_PRICE, REFUND_DAYS, type Me } from '../../../shared/types';
import { requireUser } from '../auth';
import * as db from '../db/billing';
import { activePass } from '../db/passes';
import type { Env } from '../env';
import { ApiError, json, readJson, readText, apiHeaders } from '../http';
import { memoryLimit } from '../limits';
import * as polar from './polar';
import { isSigned } from './secret';
import { ensureSetup, readSetup } from './setup';

const DAY_MS = 86_400_000;
/** 끝내지 않은 결제를 남겨 두는 기간 */
const OPEN_MS = 7 * DAY_MS;
/** 한 번에 확인하는 결제 창의 수 */
const MAX_OPEN = 5;
/** 주문에는 고객, 상품, 항목이 다 들어 있어 다른 요청보다 크다. */
const MAX_WEBHOOK_BYTES = 256 * 1024;
const CHECK_WINDOW_MS = 60_000;
const checksOver = memoryLimit(6, CHECK_WINDOW_MS);

const unavailable = () => new ApiError(403, 'billing_unavailable', '학기권 결제는 준비 중이에요.');
const passActive = () => new ApiError(409, 'pass_active', '이미 학기권을 쓰고 있어요.');
const refundClosed = () =>
  new ApiError(409, 'refund_closed', `여기서 환불할 수 있는 결제가 없어요. 결제한 때부터 ${REFUND_DAYS}일 안에만 할 수 있어요.`);
const refundUnsure = () => new ApiError(503, 'refund_unsure', '환불됐는지 확인하지 못했어요. 다시 눌러 주세요. 두 번 환불되지 않아요.');

type User = Awaited<ReturnType<typeof requireUser>>;

/** 시험 결제는 돈이 나가지 않으므로 시험 계정만 살 수 있다. 아니면 누구나 공짜로 이용권을 얻는다. */
const canBuy = (env: Env, user: User) => !!env.POLAR_SANDBOX_TOKEN && user.isTest;

function requireToken(env: Env): string {
  if (!env.POLAR_SANDBOX_TOKEN) throw unavailable();
  return env.POLAR_SANDBOX_TOKEN;
}

export async function billingOf(env: Env, user: User, now: number): Promise<Me['billing']> {
  const purchase = await db.shownPurchase(env.DB, user.id, now);
  return {
    available: canBuy(env, user),
    purchase: purchase && { ...purchase, refundUntil: purchase.paidAt + REFUND_DAYS * DAY_MS },
  };
}

const stateOf = async (env: Env, user: User, now: number) =>
  json({ pass: await activePass(env.DB, user.id, now), billing: await billingOf(env, user, now) } satisfies Partial<Me>);

/** Polar 때문에 실패했으면 failure로 바꿔 던진다. */
async function orElse<T>(failure: () => ApiError, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (error) {
    throw error instanceof polar.PolarError ? failure() : error;
  }
}

/**
 * 주문으로 구매와 이용권을 바꾸는 하나뿐인 길. 웹훅과 확인 요청이 함께 쓰고, 몇 번을 불러도 결과가 같다.
 * 누구의 이용권인지는 주문이 아니라 우리가 만든 구매 행이 정한다. 쓰지 않은 주문은 까닭만 로그에 남긴다.
 */
async function applyOrder(env: Env, order: polar.Order, productId: string, now: number): Promise<void> {
  const purchase = order.purchaseId ? await db.findPurchase(env.DB, order.purchaseId) : null;
  const reason = !purchase
    ? '모르는 구매'
    : (polar.mismatch(order, productId, purchase.checkoutId) ??
      { partly_refunded: '일부 환불', unpaid: '내지 않음', paid: null, refunded: null }[order.state]);
  if (reason) return console.warn('billing: 쓰지 않은 주문 1건', reason);

  const id = order.purchaseId!;
  if (order.state === 'refunded') return db.markRefunded(env.DB, id, order, now);
  const changed = await db.markPaid(env.DB, id, order, now, PASS_DAYS * DAY_MS);
  if (changed && !purchase!.userId) console.error('billing: 탈퇴한 계정의 결제 1건. 이용권을 만들지 않았으니 Polar에서 환불해야 함');
}

/** 결제했지만 웹훅이 오지 않은 내 구매를 Polar에 물어 반영한다. */
async function settleOpen(env: Env, token: string, userId: string, clock: () => number): Promise<void> {
  const checkouts = await db.openCheckouts(env.DB, userId, MAX_OPEN);
  if (checkouts.length === 0) return;
  const { productId } = await ensureSetup(env.DB, token, clock());
  for (const order of await polar.findOrders(token, checkouts)) await applyOrder(env, order, productId, clock());
}

export async function checkout(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  if (!canBuy(env, user)) throw unavailable();
  const token = requireToken(env);
  return orElse(
    () => new ApiError(503, 'billing_failed', '결제 화면을 열지 못했어요. 잠시 뒤에 다시 눌러 주세요.'),
    async () => {
      // 방금 낸 결제의 웹훅이 늦는 것뿐이면 또 사지 않게 한다.
      await settleOpen(env, token, user.id, clock);
      if (await activePass(env.DB, user.id, clock())) throw passActive();
      const { productId } = await ensureSetup(env.DB, token, clock());
      const id = crypto.randomUUID();
      const now = clock();
      if (!(await db.openPurchase(env.DB, { id, userId: user.id, amount: PASS_PRICE, now, staleBefore: now - OPEN_MS }))) {
        throw passActive();
      }
      try {
        const { origin } = new URL(request.url);
        const made = await polar.createCheckout(token, { productId, userId: user.id, purchaseId: id, site: origin });
        await db.setCheckout(env.DB, id, made.id);
        return json({ url: made.url });
      } catch (error) {
        // 주소를 돌려주지 않았으니 아무도 낼 수 없다. 지우지 못해도 7일 뒤에 지운다.
        await db.dropPurchase(env.DB, id).catch(() => {});
        throw error;
      }
    },
  );
}

/** 결제하고 돌아왔는데 웹훅이 늦을 때 부른다. */
export async function check(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  if (!canBuy(env, user)) throw unavailable();
  const wait = checksOver(user.id, clock());
  if (wait > 0) {
    throw new ApiError(429, 'too_many_requests', '너무 자주 확인했어요. 1분 뒤에 다시 눌러 주세요.', {
      'Retry-After': String(Math.ceil(wait / 1000)),
    });
  }
  await orElse(
    () => new ApiError(503, 'billing_unsure', '결제를 확인하지 못했어요. 잠시 뒤에 다시 눌러 주세요.'),
    () => settleOpen(env, requireToken(env), user.id, clock),
  );
  return stateOf(env, user, clock());
}

/** 결제한 때부터 7일 안에 전액을 돌려준다. 다시 불러도 Polar가 두 번 돌려주지 않는다. */
export async function refund(request: Request, env: Env, clock: () => number): Promise<Response> {
  const user = await requireUser(request, env, clock());
  const token = requireToken(env);
  // 무엇을 환불하는지 받아서, 다시 눌렀을 때 다른 결제까지 환불하지 않게 한다.
  const { id } = await readJson(request);
  if (typeof id !== 'string') throw new ApiError(400, 'bad_request', '요청 형식이 올바르지 않아요.');
  const orderId = await db.startRefund(env.DB, user.id, id, clock() - REFUND_DAYS * DAY_MS);
  if (orderId === null) {
    const purchase = await db.findPurchase(env.DB, id);
    if (purchase?.userId === user.id && purchase.status === 'refunded') return stateOf(env, user, clock());
    throw refundClosed();
  }
  await orElse(refundUnsure, async () => {
    const order = await polar.getOrder(token, orderId);
    // 앞서 보낸 요청이 처리됐으면 돌려줄 것이 남아 있지 않다.
    const done = order.state === 'refunded' || order.refundable <= 0 || (await polar.createRefund(token, orderId, order.refundable));
    if (done) return db.markRefunded(env.DB, id, order, clock());
    await db.cancelRefund(env.DB, id);
    throw new ApiError(409, 'refund_failed', '환불하지 못했어요. 학기권은 그대로 쓸 수 있어요. 잠시 뒤에 다시 눌러 주세요.');
  });
  return stateOf(env, user, clock());
}

/**
 * Polar가 부르는 주소. 로그인과 Origin 대신 서명으로 확인한다.
 * 열 번 이어서 실패하면 Polar가 웹훅을 끄므로, 서명이 틀렸거나 DB가 잠깐 멈춘 때만 실패로 답한다.
 */
export async function webhook(request: Request, env: Env, clock: () => number): Promise<Response> {
  const setup = env.POLAR_SANDBOX_TOKEN ? await readSetup(env.DB, env.POLAR_SANDBOX_TOKEN) : null;
  // 준비하기 전에는 없는 주소와 똑같이 답한다.
  if (!setup) throw new ApiError(404, 'not_found', '찾을 수 없는 주소예요.');
  const body = await readText(request, MAX_WEBHOOK_BYTES);
  if (!(await isSigned(body, request.headers, setup.webhookSecret, clock()))) {
    throw new ApiError(401, 'bad_signature', '서명이 맞지 않아요.');
  }
  const order = polar.readEvent(body);
  if (order) await applyOrder(env, order, setup.productId, clock());
  return new Response(null, { status: 202, headers: apiHeaders() });
}
