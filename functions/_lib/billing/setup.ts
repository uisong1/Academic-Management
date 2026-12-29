import * as db from '../db/billing';
import { ApiError } from '../http';
import { prepareProduct, prepareWebhook } from './polar';
import { seal, unseal } from './secret';

/** 웹훅은 어느 주소로 들어왔든 배포본 하나로만 받는다. */
const WEBHOOK_URL = 'https://academic-management.pages.dev/api/webhooks/polar';
/** 준비하던 요청이 죽었다고 보는 시간. 요청 네 번이 모두 5초씩 걸려도 그 안에 끝난다. */
const CLAIM_MS = 60_000;

export interface Setup {
  productId: string;
  webhookSecret: string;
}

async function open(token: string, row: db.SetupRow | null): Promise<Setup | null> {
  if (!row?.productId || !row.webhookSecret) return null;
  const webhookSecret = await unseal(token, row.webhookSecret);
  return webhookSecret === null ? null : { productId: row.productId, webhookSecret };
}

/** 이미 준비해 둔 것만 읽는다(DB 읽기 한 번). 없거나 토큰이 바뀌었으면 null */
export const readSetup = async (database: D1Database, token: string) => open(token, await db.findSetup(database));

/** 상품과 웹훅을 준비한다. 먼저 차지한 요청만 만들고, 나머지는 잠시 뒤에 다시 하게 한다. */
export async function ensureSetup(database: D1Database, token: string, now: number): Promise<Setup> {
  const row = await db.findSetup(database);
  const ready = await open(token, row);
  if (ready) return ready;
  const claim = crypto.randomUUID();
  if (!(await db.claimSetup(database, claim, row?.webhookSecret ?? null, now, CLAIM_MS))) {
    throw new ApiError(503, 'billing_busy', '결제를 준비하고 있어요. 잠시 뒤에 다시 눌러 주세요.');
  }
  try {
    const productId = await prepareProduct(token);
    const webhook = await prepareWebhook(token, WEBHOOK_URL);
    await db.finishSetup(database, claim, { productId, webhookId: webhook.id, webhookSecret: await seal(token, webhook.secret) });
    return { productId, webhookSecret: webhook.secret };
  } catch (error) {
    // 바로 다시 할 수 있게 놓는다. 놓지 못해도 1분 뒤에는 된다.
    await db.releaseSetup(database, claim).catch(() => {});
    throw error;
  }
}
