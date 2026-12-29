import { createHmac } from 'node:crypto';
import { randomHex } from './api';

const API = 'https://sandbox-api.polar.sh';

export interface FakeOrder extends Record<string, unknown> {
  id: string;
  status: string;
  checkout_id: string;
  refundable_amount: number;
  total_amount: number;
}
type Body = Record<string, any>;
export interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Body;
  headers: Headers;
  init: RequestInit;
}

export interface FakePolar {
  token: string;
  calls: Call[];
  products: Body[];
  webhooks: Body[];
  checkouts: Body[];
  orders: FakeOrder[];
  refunds: Body[];
  /** 응답을 바꾼다. 던지면 요청이 닿기 전에 끊긴 것이다. */
  intercept?: (call: Call) => Response | undefined;
  /** true면 처리는 했는데 응답이 끊긴다. */
  loses?: (call: Call) => boolean;
  count: (method: string, path: string) => number;
  refund: (order: FakeOrder) => void;
  fetch: typeof fetch;
  /** 결제 창에서 돈을 낸다. */
  pay: (checkoutId: string, over?: Body) => FakeOrder;
  /** Polar가 서명해서 보내는 웹훅의 본문과 헤더 */
  event: (type: string, data: unknown, now?: number, secret?: string | Buffer) => { body: string; headers: Record<string, string> };
}

const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Polar 시험 환경 흉내. 형식은 API 2026-10의 것만 따른다. 진짜 Polar가 이렇게 답한다는 증거는 아니다. */
export function fakePolar(token = `polar_oat_${randomHex(16)}`): FakePolar {
  const calls: Call[] = [];
  const products: Body[] = [];
  const webhooks: Body[] = [];
  const checkouts: Body[] = [];
  const orders: FakeOrder[] = [];
  const refunds: Body[] = [];
  const page = (items: unknown[]) => json({ items, pagination: { total_count: items.length, max_page: 1 } });

  function answer({ method, path, query, body }: Call): Response {
    const id = path.split('/').at(-1)!;
    switch (`${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}$/, ':id')}`) {
      case 'GET /v1/products/':
        return page(
          products.filter(({ metadata, is_archived }) => metadata.app === query.get('metadata[app]') && !is_archived),
        );
      case 'POST /v1/products/': {
        const made = {
          ...body, id: crypto.randomUUID(), is_archived: false, is_recurring: false,
          prices: body.prices.map((price: Body) => ({ ...price, is_archived: false })),
        };
        products.push(made);
        return json(made, 201);
      }
      case 'GET /v1/webhooks/endpoints':
        return page(webhooks);
      case 'POST /v1/webhooks/endpoints': {
        const made = { ...body, id: crypto.randomUUID(), enabled: true, secret: `polar_whs_${randomHex(16)}` };
        webhooks.push(made);
        return json(made, 201);
      }
      case 'PATCH /v1/webhooks/endpoints/:id': {
        const found = webhooks.find((each) => each.id === id)!;
        return json(Object.assign(found, body));
      }
      case 'POST /v1/checkouts/': {
        const made = { ...body, id: crypto.randomUUID(), status: 'open', url: `https://sandbox.polar.sh/checkout/polar_c_${randomHex(16)}` };
        checkouts.push(made);
        return json(made, 201);
      }
      case 'GET /v1/orders/':
        return page(orders.filter(({ checkout_id }) => query.getAll('checkout_id').includes(checkout_id)));
      case 'GET /v1/orders/:id': {
        const found = orders.find((each) => each.id === id);
        return found ? json(found) : json({ error: 'ResourceNotFound', detail: '' }, 404);
      }
      case 'POST /v1/refunds/': {
        const order = orders.find((each) => each.id === body.order_id)!;
        if (order.status === 'refunded') return json({ error: 'RefundedAlready', detail: '' }, 403);
        if (body.amount !== order.refundable_amount) return json({ detail: [] }, 422);
        refund(order);
        const made = { ...body, id: crypto.randomUUID(), status: 'succeeded' };
        refunds.push(made);
        return json(made, 201);
      }
    }
    return json({ error: 'ResourceNotFound', detail: '' }, 404);
  }

  const refund = (order: FakeOrder) =>
    Object.assign(order, { status: 'refunded', refunded_amount: order.net_amount, refundable_amount: 0 });

  const polar: FakePolar = {
    token,
    calls, products, webhooks, checkouts, orders, refunds,
    intercept: undefined,
    loses: undefined,
    count: (method: string, path: string) => calls.filter((call) => call.method === method && call.path === path).length,
    refund,

    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      if (url.origin !== API) throw new Error('시험 환경이 아닌 주소로 보냈어요');
      const headers = new Headers(init.headers);
      const call: Call = {
        method: init.method ?? 'GET', path: url.pathname, query: url.searchParams, headers, init,
        body: init.body ? JSON.parse(String(init.body)) : {},
      };
      calls.push(call);
      const changed = polar.intercept?.(call);
      if (changed) return changed;
      if (headers.get('Authorization') !== `Bearer ${polar.token}`) return json({ error: 'invalid_token' }, 401);
      const response = answer(call);
      if (polar.loses?.(call)) throw new TypeError(`연결 끊김 ${polar.token}`);
      return response;
    }) as typeof fetch,

    pay(checkoutId: string, over: Body = {}): FakeOrder {
      const checkout = checkouts.find(({ id }) => id === checkoutId)!;
      const order = {
        id: crypto.randomUUID(), status: 'paid', paid: true, currency: 'krw',
        subtotal_amount: 4455, discount_amount: 0, net_amount: 4455, tax_amount: 445, total_amount: 4900,
        refunded_amount: 0, refundable_amount: 4455, refundable_tax_amount: 445,
        product_id: checkout.products[0], checkout_id: checkoutId, metadata: checkout.metadata,
        customer: { external_id: checkout.external_customer_id, email: 'buyer@polar.test' }, items: [],
        ...over,
      };
      orders.push(order);
      return order;
    },

    event(type: string, data: unknown, now = Date.now(), secret: string | Buffer = webhooks[0]?.secret) {
      const body = JSON.stringify({ type, timestamp: new Date(now).toISOString(), api_version: '2026-10', data });
      return { body, headers: sign(body, secret, now) };
    },
  };
  return polar;
}

/** Standard Webhooks 서명. 서버 코드를 쓰지 않고 따로 계산한다. */
export function sign(body: string, key: string | Buffer, now = Date.now(), id = 'msg_1'): Record<string, string> {
  const timestamp = String(Math.floor(now / 1000));
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': `v1,${signature}` };
}
