// Polar와 닿는 유일한 파일. 주소와 칸 이름은 공식 SDK(@polar-sh/sdk 1.9.0, API 2026-10)를 따른다.
import { PASS_DAYS, PASS_PRICE } from '../../../shared/types';

/** 시험 환경만 쓴다. 실제 환경으로 바꾸는 설정은 일부러 두지 않았다. */
const API = 'https://sandbox-api.polar.sh';
const VERSION = '2026-10';
const TIMEOUT_MS = 5_000;
const CURRENCY = 'krw';
const APP = 'academic-management';
const EVENTS = ['order.paid', 'order.refunded'];

/** 답을 받지 못했거나 받아들일 수 없는 답이다. unsure면 Polar가 처리했을 수도 있다. */
export class PolarError extends Error {
  constructor(readonly unsure: boolean) {
    super('Polar 요청 실패');
  }
}

/** 결제 회사와 상관없이 쓰는 주문의 모양 */
export interface Order {
  id: string;
  /** 결제 창을 만들 때 넣은 우리 구매 번호 */
  purchaseId: string | null;
  checkoutId: string | null;
  productId: string | null;
  currency: string;
  discount: number;
  total: number;
  /** 아직 돌려줄 수 있는 금액 */
  refundable: number;
  state: 'paid' | 'refunded' | 'partly_refunded' | 'unpaid';
}

type Data = Record<string, unknown>;
const isObject = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null);

/** 토큰, 주소, 번호, 받은 내용은 로그에 남기지 않는다. */
async function send(token: string, method: string, path: string, body?: object): Promise<{ status: number; data: Data }> {
  const label = `${method} ${path.split(/[/?]/, 3).join('/')}`;
  let status: number;
  let text: string;
  try {
    const response = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Polar-Version': VERSION, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    console.error('billing: 응답 없음', label, error instanceof Error ? error.name : 'unknown');
    throw new PolarError(true);
  }
  const ok = status >= 200 && status < 300;
  if (!ok) console.error('billing: 거절됨', label, status);
  if (!ok && (status < 400 || status >= 500 || status === 408 || status === 429)) throw new PolarError(true);
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (isObject(data)) return { status, data };
  if (ok) throw new PolarError(true);
  return { status, data: {} };
}

/** 성공한 답만 돌려준다. */
async function request(token: string, method: string, path: string, body?: object): Promise<Data> {
  const { status, data } = await send(token, method, path, body);
  if (status >= 300) throw new PolarError(false);
  return data;
}

const list = async (token: string, path: string) => {
  const { items } = await request(token, 'GET', path);
  return Array.isArray(items) ? items.filter(isObject) : [];
};

/** 번호처럼 꼭 있어야 하는 글자 칸 */
function field(data: Data, name: string): string {
  const value = data[name];
  if (typeof value === 'string' && value) return value;
  console.error('billing: 답에 칸이 없음', name);
  throw new PolarError(true);
}

const PRICE = { amount_type: 'fixed', price_currency: CURRENCY, price_amount: PASS_PRICE, tax_behavior: 'inclusive' };

const isOurProduct = ({ metadata, is_archived, is_recurring, prices }: Data) => {
  const live = Array.isArray(prices) ? prices.filter((price) => isObject(price) && !price.is_archived) : [];
  return (
    isObject(metadata) && metadata.app === APP && !is_archived && !is_recurring && live.length === 1 &&
    Object.entries(PRICE).every(([name, value]) => live[0][name] === value)
  );
};

/** 우리 표식과 가격이 같은 상품이 있으면 다시 쓰고, 없으면 만든다. */
export async function prepareProduct(token: string): Promise<string> {
  const query = new URLSearchParams({ 'metadata[app]': APP, is_archived: 'false', is_recurring: 'false', limit: '100' });
  const found = (await list(token, `/v1/products/?${query}`)).find(isOurProduct);
  const product =
    found ??
    (await request(token, 'POST', '/v1/products/', {
      name: `시험과제 달력 학기권 ${PASS_DAYS}일`,
      metadata: { app: APP },
      prices: [PRICE],
    }));
  return field(product, 'id');
}

/** 같은 주소의 웹훅이 있으면 우리 설정으로 고쳐서 다시 쓰고, 없으면 만든다. */
export async function prepareWebhook(token: string, url: string): Promise<{ id: string; secret: string }> {
  const settings = { url, format: 'raw', api_version: VERSION, events: EVENTS };
  const found = (await list(token, '/v1/webhooks/endpoints?limit=100')).find((each) => each.url === url);
  // 여러 번 실패하면 Polar가 웹훅을 끈다. 다시 준비할 때 켠다.
  const webhook = found
    ? await request(token, 'PATCH', `/v1/webhooks/endpoints/${encodeURIComponent(field(found, 'id'))}`, { ...settings, enabled: true })
    : await request(token, 'POST', '/v1/webhooks/endpoints', settings);
  return { id: field(webhook, 'id'), secret: field(webhook, 'secret') };
}

/** 결제 창의 주소는 Polar 시험 환경의 것만 믿는다. */
function isCheckoutUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, username, password, port, hostname } = new URL(value);
  return protocol === 'https:' && !username && !password && !port && hostname === 'sandbox.polar.sh';
}

/** 이메일은 보내지 않는다. 사는 사람이 결제 창에 직접 적는다. */
export async function createCheckout(
  token: string,
  { productId, userId, purchaseId, site }: { productId: string; userId: string; purchaseId: string; site: string },
): Promise<{ id: string; url: string }> {
  const checkout = await request(token, 'POST', '/v1/checkouts/', {
    products: [productId],
    external_customer_id: userId,
    metadata: { purchase_id: purchaseId },
    currency: CURRENCY,
    locale: 'ko',
    allow_discount_codes: false,
    success_url: `${site}/app/?paid=1`,
    return_url: `${site}/app/`,
  });
  const url = field(checkout, 'url');
  if (!isCheckoutUrl(url)) {
    console.error('billing: 결제 창 주소가 Polar 시험 환경이 아님');
    throw new PolarError(false);
  }
  return { id: field(checkout, 'id'), url };
}

const STATES: Record<string, Order['state']> = { paid: 'paid', refunded: 'refunded', partially_refunded: 'partly_refunded' };

/** 웹훅과 API가 주는 주문을 우리 모양으로 바꾼다. 읽을 수 없으면 null */
export function readOrder(value: unknown): Order | null {
  if (!isObject(value)) return null;
  const { id, status, paid, metadata, currency, discount_amount, total_amount, refundable_amount } = value;
  if (
    typeof id !== 'string' || typeof status !== 'string' || typeof currency !== 'string' ||
    typeof discount_amount !== 'number' || typeof total_amount !== 'number' || typeof refundable_amount !== 'number'
  ) return null;
  return {
    id,
    purchaseId: isObject(metadata) ? textOrNull(metadata.purchase_id) : null,
    checkoutId: textOrNull(value.checkout_id),
    productId: textOrNull(value.product_id),
    currency,
    discount: discount_amount,
    total: total_amount,
    refundable: refundable_amount,
    state: status === 'paid' && paid !== true ? 'unpaid' : (STATES[status] ?? 'unpaid'),
  };
}

/** 이 결제 창들에서 생긴 주문 */
export async function findOrders(token: string, checkoutIds: string[]): Promise<Order[]> {
  const query = new URLSearchParams([...checkoutIds.map((id) => ['checkout_id', id]), ['limit', '100']]);
  return (await list(token, `/v1/orders/?${query}`)).map(readOrder).filter((order) => order !== null);
}

export async function getOrder(token: string, id: string): Promise<Order> {
  const order = readOrder(await request(token, 'GET', `/v1/orders/${encodeURIComponent(id)}`));
  if (!order) throw new PolarError(true);
  return order;
}

const ALREADY = ['RefundedAlready', 'RefundPaymentAlreadyRefundedByStripe'];

/** 돌려줬거나 이미 돌려준 것이면 true, 돌려주지 않은 것이 분명하면 false. 알 수 없으면 던진다. */
export async function createRefund(token: string, orderId: string, amount: number): Promise<boolean> {
  const { status, data } = await send(token, 'POST', '/v1/refunds/', {
    order_id: orderId,
    reason: 'customer_request',
    amount,
    revoke_benefits: true,
  });
  // 토큰의 권한이 모자라도 403이라서 상태만 보지 않고 이름까지 본다.
  if (status >= 300) return (status === 403 || status === 409) && ALREADY.includes(String(data.error));
  if (data.status === 'succeeded' || data.status === 'pending') return true;
  if (data.status === 'failed' || data.status === 'canceled') return false;
  throw new PolarError(true);
}

/** 우리가 만든 결제에서 나온, 값을 다 낸 주문인지. 아니면 그 까닭 */
export function mismatch(order: Order, productId: string, checkoutId: string | null): string | null {
  if (order.checkoutId === null || order.checkoutId !== checkoutId) return '다른 결제 창';
  if (order.productId !== productId) return '다른 상품';
  if (order.currency !== CURRENCY) return '다른 통화';
  if (order.discount !== 0) return '할인';
  return null;
}

/** 이용권에 영향을 주는 사건이면 그 주문 */
export function readEvent(body: string): Order | null {
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  return isObject(event) && EVENTS.includes(String(event.type)) ? readOrder(event.data) : null;
}
