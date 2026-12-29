import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Me } from '../shared/types';
import { createTestApi } from './helpers/api';
import { fakePolar, sign, type Call, type FakeOrder, type FakePolar } from './helpers/polar';
import { addItem, get, userIdOf } from './helpers/schedule';

const DAY = 86_400_000;
const HOUR = 3_600_000;

let api: Awaited<ReturnType<typeof createTestApi>>;
let polar: FakePolar;
let a: string;
let b: string;
const logs: unknown[][] = [];

beforeEach(async () => {
  api = await createTestApi();
  polar = fakePolar();
  api.env.POLAR_SANDBOX_TOKEN = polar.token;
  vi.stubGlobal('fetch', polar.fetch);
  logs.length = 0;
  for (const name of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, name).mockImplementation((...args) => void logs.push(args));
  }
  a = (await api.signup('a@example.com')).cookie;
  b = (await api.signup('b@example.com')).cookie;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await api.dispose();
});

type Billing = Pick<Me, 'pass' | 'billing'>;
const me = async (cookie = a, now?: number) =>
  (await (await api.call('GET', '/api/me', { cookie, now })).json()) as Me;
const post = (path: string, cookie: string, now?: number, body?: unknown) =>
  api.call('POST', `/api/billing/${path}`, { cookie, now, body });
const codeOf = async (res: Response) => [res.status, ((await res.json()) as { error: { code: string } }).error.code];
const rows = async <T = Record<string, unknown>>(sql: string) => (await api.db.prepare(sql).all()).results as T[];
const purchases = () => rows<{ id: string; status: string; user_id: string | null; checkout_id: string; order_id: string }>('SELECT * FROM purchases ORDER BY rowid');
const passes = () => rows<{ id: string; user_id: string; source: string; starts_at: number; ends_at: number; revoked_at: number | null }>('SELECT * FROM passes ORDER BY rowid');
const counts = async () =>
  Object.fromEntries(
    (await rows<{ name: string; n: number }>("SELECT name, SUM(count) AS n FROM daily_counts WHERE name IN ('pay', 'refund') GROUP BY name")).map(({ name, n }) => [name, n]),
  );

/** 결제 창을 연다. */
async function checkout(cookie = a, now?: number) {
  const res = await post('checkout', cookie, now);
  if (res.status !== 200) throw new Error(`결제 창 실패 ${res.status}: ${await res.text()}`);
  expect(((await res.json()) as { url: string }).url).toBe(polar.checkouts.at(-1)!.url);
  return polar.checkouts.at(-1)!;
}
const deliver = ({ body, headers }: { body: string; headers: Record<string, string> }, now?: number) =>
  api.call('POST', '/api/webhooks/polar', { origin: null, body, headers, now });
const paid = (order: FakeOrder, now = Date.now()) => deliver(polar.event('order.paid', order, now), now);
const refunded = (order: FakeOrder, now = Date.now()) => deliver(polar.event('order.refunded', order, now), now);
/** 몇 달 뒤를 볼 수 있게 로그인을 늘린다. */
const stayLoggedIn = () => api.db.prepare('UPDATE sessions SET expires_at = expires_at + ?').bind(400 * DAY).run();
/** 결제하고 웹훅까지 받는다. */
async function buy(cookie = a, now = Date.now()) {
  const order = polar.pay((await checkout(cookie, now)).id);
  expect((await paid(order, now)).status).toBe(202);
  return order;
}
const refund = async (cookie = a, now = Date.now(), id?: string) =>
  post('refund', cookie, now, { id: id ?? (await me(cookie, now)).billing.purchase?.id ?? crypto.randomUUID() });

describe('살 수 있는 계정', () => {
  it('토큰이 없으면 준비 중이고, 결제는 403, 웹훅은 404다', async () => {
    delete api.env.POLAR_SANDBOX_TOKEN;
    expect((await me()).billing).toEqual({ available: false, purchase: null });
    for (const path of ['checkout', 'check', 'refund']) {
      expect(await codeOf(await post(path, a))).toEqual([403, 'billing_unavailable']);
    }
    const body = '{}';
    const res = await deliver({ body, headers: sign(body, 'x') });
    const unknown = await api.call('GET', '/api/none');
    expect([res.status, await res.text()]).toEqual([404, await unknown.text()]);
    expect(polar.calls).toEqual([]);
  });

  it('시험 계정이 아니면 토큰이 있어도 살 수 없다', async () => {
    expect((await me()).billing).toEqual({ available: true, purchase: null });
    await api.db.prepare("UPDATE users SET is_test = 0 WHERE email = 'a@example.com'").run();
    expect((await me()).billing.available).toBe(false);
    expect(await codeOf(await post('checkout', a))).toEqual([403, 'billing_unavailable']);
    expect(await codeOf(await post('check', a))).toEqual([403, 'billing_unavailable']);
    expect(await purchases()).toEqual([]);
    expect(polar.calls).toEqual([]);
  });

  it('로그인하지 않았거나 다른 사이트에서 보냈으면 막는다', async () => {
    for (const path of ['checkout', 'check', 'refund']) {
      expect((await api.call('POST', `/api/billing/${path}`)).status).toBe(401);
      expect((await api.call('POST', `/api/billing/${path}`, { cookie: a, origin: null })).status).toBe(403);
    }
  });

  it('이미 이용권이 있으면 409다', async () => {
    await api.grantPass('a@example.com');
    expect(await codeOf(await post('checkout', a))).toEqual([409, 'pass_active']);
    expect(await purchases()).toEqual([]);
  });
});

describe('결제 창 만들기', () => {
  it('정해 둔 값만 보내고 이메일은 보내지 않는다', async () => {
    const made = await checkout();
    const [row] = await purchases();
    expect(row).toMatchObject({ status: 'open', amount: 4900, currency: 'krw', is_test: 1, checkout_id: made.id, order_id: null, paid_at: null });
    const { headers, init, body } = polar.calls.find(({ path }) => path === '/v1/checkouts/')!;
    expect(body).toEqual({
      products: [polar.products[0]!.id],
      external_customer_id: await userIdOf(api, 'a@example.com'),
      metadata: { purchase_id: row!.id },
      currency: 'krw',
      locale: 'ko',
      allow_discount_codes: false,
      success_url: 'https://app.test/app/?paid=1',
      return_url: 'https://app.test/app/',
    });
    expect(init.redirect).toBe('manual');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(headers.get('Polar-Version')).toBe('2026-10');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(JSON.stringify(polar.calls.map((call) => call.body))).not.toContain('@example.com');
  });

  it.each([
    'http://sandbox.polar.sh/checkout/x', 'https://polar.sh/checkout/x', 'https://evil.test/', 'https://sandbox.polar.sh.evil.test/',
    'https://evilsandbox.polar.sh/', 'https://user@sandbox.polar.sh/', 'https://sandbox.polar.sh:8443/', 'javascript:alert(1)', null,
  ])('Polar 시험 환경이 아닌 주소(%s)는 돌려주지 않는다', async (url) => {
    polar.intercept = ({ path }) => (path === '/v1/checkouts/' ? Response.json({ id: 'c', url }, { status: 201 }) : undefined);
    const res = await post('checkout', a);
    expect(await codeOf(res)).toEqual([503, 'billing_failed']);
    expect(await purchases()).toEqual([]);
  });

  it.each([
    ['끊김', () => { throw new TypeError('끊김'); }],
    ['500', () => new Response('x', { status: 500 })],
    ['302', () => new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } })],
    ['422', () => Response.json({ detail: [] }, { status: 422 })],
    ['401', () => Response.json({ error: 'invalid_token' }, { status: 401 })],
    ['JSON이 아닌 200', () => new Response('<html>')],
  ])('Polar가 실패하면(%s) 503이고 다시 하면 된다', async (_, respond) => {
    polar.intercept = ({ path }) => (path === '/v1/checkouts/' ? respond() : undefined);
    expect(await codeOf(await post('checkout', a))).toEqual([503, 'billing_failed']);
    expect(await purchases()).toEqual([]);
    polar.intercept = undefined;
    await checkout();
    expect(await purchases()).toHaveLength(1);
  });

  it('만든 지 7일이 지난 open만 새 결제를 만들 때 지운다', async () => {
    const now = Date.now();
    await checkout(a, now);
    await checkout(b, now + DAY);
    await buy(b, now + DAY);
    await checkout(a, now + 7 * DAY + 1);
    expect((await purchases()).map(({ status }) => status)).toEqual(['open', 'paid', 'open']);
  });

  it('앞서 낸 결제의 웹훅이 늦으면, 또 사기 전에 그 결제부터 확인한다', async () => {
    const first = await checkout();
    polar.pay(first.id);
    expect(await codeOf(await post('checkout', a))).toEqual([409, 'pass_active']);
    expect(polar.checkouts).toHaveLength(1);
    expect((await me()).pass).not.toBeNull();
  });
});

describe('준비 과정', () => {
  const setup = () => rows<Record<string, string | number | null>>('SELECT * FROM billing_setup');

  it('상품과 웹훅을 한 번만 만들고, 비밀 값은 암호화해 둔다', async () => {
    await checkout(a);
    await checkout(b);
    expect(polar.products).toHaveLength(1);
    expect(polar.products[0]).toMatchObject({
      name: '시험과제 달력 학기권 180일',
      metadata: { app: 'academic-management' },
      prices: [{ amount_type: 'fixed', price_currency: 'krw', price_amount: 4900, tax_behavior: 'inclusive' }],
    });
    expect(polar.webhooks).toHaveLength(1);
    expect(polar.webhooks[0]).toMatchObject({
      url: 'https://academic-management.pages.dev/api/webhooks/polar',
      format: 'raw', api_version: '2026-10', events: ['order.paid', 'order.refunded'],
    });
    const stored = JSON.stringify(await setup());
    expect(stored).toContain(polar.products[0]!.id);
    expect(stored).not.toContain(polar.webhooks[0]!.secret);
    expect(stored).not.toContain(polar.token);
    expect(polar.count('GET', '/v1/products/')).toBe(1);
  });

  it('동시에 준비해도 상품과 웹훅은 하나다', async () => {
    const results = await Promise.all([post('checkout', a), post('checkout', b), post('checkout', a), post('checkout', b)]);
    expect(results.some(({ status }) => status === 200)).toBe(true);
    for (const res of results) if (res.status !== 200) expect(await codeOf(res)).toEqual([503, 'billing_busy']);
    expect([polar.products.length, polar.webhooks.length]).toEqual([1, 1]);
  });

  it.each(['/v1/products/', '/v1/webhooks/endpoints'])('%s의 응답이 끊겨도 다시 하면 하나만 있다', async (target) => {
    polar.loses = ({ method, path }) => method === 'POST' && path === target;
    expect(await codeOf(await post('checkout', a))).toEqual([503, 'billing_failed']);
    polar.loses = undefined;
    await checkout();
    expect([polar.products.length, polar.webhooks.length]).toEqual([1, 1]);
  });

  it('차지한 쪽이 죽으면 1분 뒤에 다시 할 수 있다', async () => {
    const now = Date.now();
    await api.db.prepare("INSERT INTO billing_setup (id, claim, claimed_at) VALUES ('sandbox', 'dead', ?)").bind(now).run();
    expect(await codeOf(await post('checkout', a, now + 59_000))).toEqual([503, 'billing_busy']);
    await checkout(a, now + 60_000);
    // 뒤늦게 깨어난 쪽은 덮어쓰지 못한다.
    expect((await setup())[0]).toMatchObject({ product_id: polar.products[0]!.id, claim: null });
  });

  it('토큰이 바뀌면 있던 상품과 웹훅을 다시 써서 새로 준비한다', async () => {
    await checkout();
    const [before] = await setup();
    polar.token = `polar_oat_${'n'.repeat(20)}`;
    api.env.POLAR_SANDBOX_TOKEN = polar.token;
    const body = '{}';
    expect((await deliver({ body, headers: sign(body, polar.webhooks[0]!.secret) })).status).toBe(404);
    const order = await buy(b);
    expect(order.product_id).toBe(before!.product_id);
    const [after] = await setup();
    expect(after!.webhook_secret).not.toBe(before!.webhook_secret);
    expect([polar.products.length, polar.webhooks.length]).toEqual([1, 1]);
  });

  it('꺼졌거나 설정이 다른 웹훅은 고쳐 쓰고, 값이 다른 상품은 쓰지 않는다', async () => {
    polar.products.push(
      { id: crypto.randomUUID(), metadata: { app: 'academic-management' }, is_archived: false, is_recurring: false, prices: [{ amount_type: 'fixed', price_currency: 'usd', price_amount: 4900, is_archived: false }] },
      { id: crypto.randomUUID(), metadata: { app: 'other' }, is_archived: false, is_recurring: false, prices: [] },
    );
    const url = 'https://academic-management.pages.dev/api/webhooks/polar';
    polar.webhooks.push(
      { id: crypto.randomUUID(), url: 'https://other.test/', secret: 'polar_whs_other', enabled: true, events: [] },
      { id: crypto.randomUUID(), url, secret: 'polar_whs_old', enabled: false, format: 'raw', api_version: '2026-04', events: ['order.paid'] },
    );
    const order = polar.pay((await checkout()).id);
    expect(polar.products).toHaveLength(3);
    expect(polar.webhooks).toHaveLength(2);
    expect(polar.webhooks[1]).toMatchObject({ enabled: true, api_version: '2026-10', events: ['order.paid', 'order.refunded'] });
    expect((await deliver(polar.event('order.paid', order, Date.now(), 'polar_whs_old'))).status).toBe(202);
    expect((await me()).pass).not.toBeNull();
  });
});

describe('웹훅 서명', () => {
  let order: FakeOrder;
  let secret: string;
  beforeEach(async () => {
    order = polar.pay((await checkout()).id);
    secret = polar.webhooks[0]!.secret;
  });
  const rejected = async (event: { body: string; headers: Record<string, string> }, now?: number) => {
    expect(await codeOf(await deliver(event, now))).toEqual([401, 'bad_signature']);
    expect((await purchases())[0]!.status).toBe('open');
    expect(await passes()).toEqual([]);
  };

  it('비밀 값 글자 그대로를 키로 쓴 서명을 받는다', async () => {
    expect((await paid(order)).status).toBe(202);
    expect(await passes()).toHaveLength(1);
  });

  it('whsec_를 뗀 base64를 푼 키로 한 서명도 받는다', async () => {
    const key = Buffer.from('0123456789abcdef01234567');
    polar.webhooks[0]!.secret = `whsec_${key.toString('base64')}`;
    await api.db.prepare('DELETE FROM billing_setup').run();
    await checkout(b);
    expect((await deliver(polar.event('order.paid', order, Date.now(), key))).status).toBe(202);
    expect(await passes()).toHaveLength(1);
  });

  it('틀린 비밀 값, 빈 서명, 다른 버전은 401이다', async () => {
    const event = polar.event('order.paid', order);
    await rejected(polar.event('order.paid', order, Date.now(), 'polar_whs_wrong'));
    for (const signature of ['v1,', 'v1', 'x', 'v1,!!!', event.headers['webhook-signature']!.replace('v1,', 'v2,')]) {
      await rejected({ ...event, headers: { ...event.headers, 'webhook-signature': signature } });
    }
  });

  it('서명이 여럿이면 하나만 맞아도 된다', async () => {
    const event = polar.event('order.paid', order);
    event.headers['webhook-signature'] = `v1,AAAA v2,x ${event.headers['webhook-signature']}`;
    expect((await deliver(event)).status).toBe(202);
  });

  it.each(['webhook-id', 'webhook-timestamp', 'webhook-signature'])('%s 헤더가 없거나 바뀌면 401이다', async (name) => {
    const { body, headers } = polar.event('order.paid', order);
    const { [name]: _, ...rest } = headers;
    await rejected({ body, headers: rest });
    if (name !== 'webhook-signature') await rejected({ body, headers: { ...headers, [name]: name === 'webhook-id' ? 'msg_2' : 'abc' } });
  });

  it('본문이 한 글자만 바뀌어도 401이다', async () => {
    const { body, headers } = polar.event('order.paid', order);
    await rejected({ body: body.replace('4900', '4901'), headers });
  });

  it('5분보다 오래되거나 앞선 것은 401이다', async () => {
    const now = Math.floor(Date.now() / 1000) * 1000;
    const event = polar.event('order.paid', order, now);
    await rejected(event, now + 301_000);
    await rejected(event, now - 301_000);
    expect((await deliver(event, now + 299_000)).status).toBe(202);
  });

  it('모르는 사건과 읽을 수 없는 내용은 202이고 바꾸지 않는다', async () => {
    const odd = ['{', '[]', 'null', '"x"', '{"type":"order.paid"}', '{"type":"order.paid","data":{"id":1}}'];
    for (const body of [...odd, polar.event('customer.created', order).body, polar.event('order.updated', order).body]) {
      expect((await deliver({ body, headers: sign(body, secret) })).status).toBe(202);
    }
    expect(await passes()).toEqual([]);
  });

  it('64KB가 넘는 주문은 받고, 256KB가 넘으면 413이다', async () => {
    expect((await paid({ ...order, padding: '가'.repeat(30_000) })).status).toBe(202);
    expect(await passes()).toHaveLength(1);
    expect((await paid({ ...order, padding: 'x'.repeat(256 * 1024) })).status).toBe(413);
  });

  it('DB가 실패하면 500이라 Polar가 다시 보낸다', async () => {
    const real = api.env.DB;
    api.env.DB = { prepare: real.prepare.bind(real), batch: () => Promise.reject(new Error('잠깐 멈춤')) } as unknown as typeof real;
    expect((await paid(order)).status).toBe(500);
    api.env.DB = real;
    expect((await paid(order)).status).toBe(202);
    expect(await passes()).toHaveLength(1);
  });

  it('웹훅 말고 다른 주소는 여전히 Origin을 확인한다', async () => {
    for (const path of ['/api/billing/checkout', '/api/items', '/api/webhooks/polar/']) {
      expect((await api.call('POST', path, { cookie: a, origin: null, body: {} })).status).toBe(403);
    }
  });
});

describe('결제 확인', () => {
  it('결제한 때부터 180일 이용권을 켠다', async () => {
    const now = Date.now();
    await buy(a, now);
    const [purchase] = await purchases();
    const [pass] = await passes();
    expect(purchase).toMatchObject({ status: 'paid', order_id: polar.orders[0]!.id, amount: 4900, paid_at: now });
    expect(pass).toEqual({ id: purchase!.id, user_id: purchase!.user_id, source: 'polar', starts_at: now, ends_at: now + 180 * DAY, revoked_at: null, created_at: now });
    expect(await me(a, now)).toMatchObject({
      pass: { endsAt: now + 180 * DAY },
      imports: { limit: null },
      billing: { available: true, purchase: { id: purchase!.id, paidAt: now, refundUntil: now + 7 * DAY, status: 'paid' } },
    });
    await stayLoggedIn();
    expect((await me(a, now + 180 * DAY - 1)).pass).not.toBeNull();
    expect((await me(a, now + 180 * DAY)).pass).toBeNull();
  });

  it('같은 알림이 세 번, 동시에 두 번 와도 이용권 하나, pay 1이다', async () => {
    const order = polar.pay((await checkout()).id);
    const now = Date.now();
    await Promise.all([paid(order, now), paid(order, now)]);
    for (const later of [1, 2, 3]) expect((await paid(order, now + later * 1000)).status).toBe(202);
    expect(await passes()).toHaveLength(1);
    expect(await counts()).toEqual({ pay: 1 });
  });

  it('관리자가 지운 이용권을 다시 온 알림이 되살리지 않는다', async () => {
    const order = await buy();
    await api.db.prepare('DELETE FROM passes').run();
    await paid(order, Date.now() + 5000);
    expect(await passes()).toEqual([]);
  });

  it('A의 결제로 B가 켜지지 않는다. 주문에 적힌 고객은 믿지 않는다', async () => {
    const order = polar.pay((await checkout()).id, {
      customer: { external_id: await userIdOf(api, 'b@example.com') },
      customer_id: 'b',
    });
    await paid(order);
    expect((await me(b)).pass).toBeNull();
    expect((await me(b)).billing.purchase).toBeNull();
    expect((await passes())[0]!.user_id).toBe(await userIdOf(api, 'a@example.com'));
  });

  it.each<[string, Record<string, unknown>]>([
    ['다른 상품', { product_id: crypto.randomUUID() }],
    ['다른 결제 창', { checkout_id: crypto.randomUUID() }],
    ['결제 창 없음', { checkout_id: null }],
    ['할인', { discount_amount: 1 }],
    ['다른 통화', { currency: 'usd' }],
    ['모르는 구매', { metadata: { purchase_id: crypto.randomUUID() } }],
    ['구매 번호 없음', { metadata: {} }],
    ['끝내지 않은 결제', { status: 'pending', paid: false }],
    ['취소한 결제', { status: 'void', paid: false }],
    ['일부 환불', { status: 'partially_refunded', refunded_amount: 100 }],
  ])('%s은(는) 켜지 않고 202로 답한다', async (_, over) => {
    const order = polar.pay((await checkout()).id, over);
    expect((await paid(order)).status).toBe(202);
    expect(await passes()).toEqual([]);
    expect((await purchases())[0]!.status).toBe('open');
    expect(await counts()).toEqual({});
  });

  it('A의 결제 창 주문에 B의 구매 번호를 넣어도 둘 다 켜지지 않는다', async () => {
    const mine = await checkout(a);
    await checkout(b);
    const theirs = (await purchases())[1]!.id;
    await paid(polar.pay(mine.id, { metadata: { purchase_id: theirs } }));
    expect(await passes()).toEqual([]);
  });

  it('결제 창을 둘 열어 둘 다 내면 뒤의 것은 앞의 끝부터 시작한다', async () => {
    const now = Date.now();
    const [first, second] = [await checkout(a, now), await checkout(a, now)];
    await paid(polar.pay(first.id), now);
    await paid(polar.pay(second.id), now + 1000);
    const [one, two] = await passes();
    expect(two!.starts_at).toBe(one!.ends_at);
    expect(two!.ends_at).toBe(one!.ends_at + 180 * DAY);
    await stayLoggedIn();
    expect((await me(a, one!.ends_at)).pass).toEqual({ endsAt: two!.ends_at });
    expect(await counts()).toEqual({ pay: 2 });
  });

  it('돌아온 표시(?paid=1)나 확인 요청만으로는 켜지지 않는다', async () => {
    await checkout();
    const res = await post('check', a);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pass: null, billing: { available: true, purchase: null } });
  });

  it('웹훅이 늦으면 확인 요청이 켜고, 뒤늦은 웹훅은 더 켜지 않는다', async () => {
    const order = polar.pay((await checkout()).id);
    const state = (await (await post('check', a)).json()) as Billing;
    expect(state.pass).not.toBeNull();
    expect(state.billing.purchase!.status).toBe('paid');
    await paid(order);
    expect(await passes()).toHaveLength(1);
    expect(await counts()).toEqual({ pay: 1 });
  });

  it('B의 확인 요청은 A의 결제를 묻지 않는다', async () => {
    polar.pay((await checkout()).id);
    await post('check', b);
    expect(polar.count('GET', '/v1/orders/')).toBe(0);
    expect(await passes()).toEqual([]);
  });

  it('확인하지 못하면 503이고, 1분에 여섯 번까지다', async () => {
    const now = Math.ceil(Date.now() / 60_000) * 60_000;
    await checkout(a, now);
    polar.intercept = () => { throw new TypeError('끊김'); };
    for (let n = 0; n < 6; n++) expect(await codeOf(await post('check', a, now + n))).toEqual([503, 'billing_unsure']);
    const over = await post('check', a, now + 10);
    expect(over.headers.get('Retry-After')).toBe('60');
    expect(await codeOf(over)).toEqual([429, 'too_many_requests']);
    expect((await post('check', b, now + 10)).status).toBe(200);
    polar.intercept = undefined;
    expect((await post('check', a, now + 60_000)).status).toBe(200);
  });

  it('돌아온 뒤 1분 동안 상태를 물어도 읽기 한도에 걸리지 않는다', async () => {
    const now = Math.ceil(Date.now() / 60_000) * 60_000;
    for (let n = 0; n < 40; n++) expect((await api.call('GET', '/api/me', { cookie: a, now: now + n })).status).toBe(200);
  });
});

describe('환불', () => {
  it('전부 돌려주고 이용권을 바로 끈다. 구독 주소는 404, 일정은 남는다', async () => {
    const now = Date.now();
    const order = await buy(a, now);
    await addItem(api, a, { title: '남는 과제' });
    const { url } = (await (await api.call('POST', '/api/feed', { cookie: a, now })).json()) as { url: string };
    const feed = () => api.call('GET', new URL(url).pathname, { now: now + 1000 });
    expect((await feed()).status).toBe(200);

    const res = await refund(a, now + 1000);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ pass: null, billing: { available: true, purchase: { status: 'refunded' } } });
    expect(polar.calls.find(({ path }) => path === '/v1/refunds/')!.body).toEqual({
      order_id: order.id, reason: 'customer_request', amount: 4455, revoke_benefits: true,
    });
    expect((await passes())[0]!.revoked_at).toBe(now + 1000);
    expect((await feed()).status).toBe(404);
    expect((await get<{ items: unknown[] }>(api, a, '/api/items')).items).toHaveLength(1);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });

    // 뒤늦은 웹훅은 또 세지 않고, 다시 살 수 있다.
    await refunded(order, now + 2000);
    await paid(order, now + 3000);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
    expect((await me(a, now + 3000)).pass).toBeNull();
    await buy(a, now + 4000);
    expect(await me(a, now + 4000)).toMatchObject({ pass: { endsAt: now + 4000 + 180 * DAY }, billing: { purchase: { status: 'paid' } } });
  });

  it('6일 23시간에는 되고 7일에는 안 된다', async () => {
    const now = Date.now();
    await buy(a, now);
    await buy(b, now);
    expect(await codeOf(await refund(a, now + 7 * DAY))).toEqual([409, 'refund_closed']);
    expect(polar.refunds).toEqual([]);
    expect((await me(a, now + 7 * DAY)).pass).not.toBeNull();
    expect((await refund(b, now + 7 * DAY - HOUR)).status).toBe(200);
    expect(polar.refunds).toHaveLength(1);
  });

  it('남의 구매, 없는 구매, 내지 않은 구매는 환불할 수 없다', async () => {
    await buy(a);
    await checkout(b);
    const [theirs, open] = await purchases();
    for (const id of [theirs!.id, open!.id, crypto.randomUUID()]) {
      expect(await codeOf(await refund(b, Date.now(), id))).toEqual([409, 'refund_closed']);
    }
    for (const body of [undefined, {}, { id: 1 }]) expect((await post('refund', a, undefined, body)).status).toBe(400);
    expect(polar.count('POST', '/v1/refunds/')).toBe(0);
    expect((await me(a)).pass).not.toBeNull();
  });

  it('두 번, 동시에 눌러도 한 번만 환불된다', async () => {
    await buy();
    const { id } = (await me()).billing.purchase!;
    const both = await Promise.all([refund(a, Date.now(), id), refund(a, Date.now(), id)]);
    expect(both.map(({ status }) => status)).toEqual([200, 200]);
    expect((await refund(a, Date.now(), id)).status).toBe(200);
    expect(polar.refunds).toHaveLength(1);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
  });

  it('처리는 됐는데 응답이 끊기면 확인하지 못했다고 답하고, 다시 누르면 끝난다', async () => {
    const now = Date.now();
    await buy(a, now);
    polar.loses = ({ path }) => path === '/v1/refunds/';
    expect(await codeOf(await refund(a, now))).toEqual([503, 'refund_unsure']);
    expect((await me()).billing.purchase!.status).toBe('refunding');
    expect((await me()).pass).not.toBeNull();
    polar.loses = undefined;
    // 7일 안에 시작했으면 그 뒤에도 이어서 끝낸다.
    expect((await refund(a, now + 7 * DAY + HOUR)).status).toBe(200);
    expect(polar.refunds).toHaveLength(1);
    expect((await me(a, now + 7 * DAY + HOUR)).pass).toBeNull();
  });

  const answers = (respond: () => Response) => (call: Call) => (call.path === '/v1/refunds/' ? respond() : undefined);

  it.each([
    ['pending', () => Response.json({ id: 'r', status: 'pending' }, { status: 201 })],
    ['403 이미 환불됨', () => Response.json({ error: 'RefundedAlready' }, { status: 403 })],
    ['409 이미 환불됨', () => Response.json({ error: 'RefundPaymentAlreadyRefundedByStripe' }, { status: 409 })],
  ])('%s은 환불로 본다', async (_, respond) => {
    await buy();
    polar.intercept = answers(respond);
    expect((await refund()).status).toBe(200);
    expect((await me()).pass).toBeNull();
  });

  it.each([
    ['failed', () => Response.json({ id: 'r', status: 'failed' }, { status: 201 })],
    ['canceled', () => Response.json({ id: 'r', status: 'canceled' }, { status: 201 })],
    ['422', () => Response.json({ detail: [] }, { status: 422 })],
    ['권한 없는 토큰의 403', () => Response.json({ error: 'insufficient_scope' }, { status: 403 })],
  ])('%s이면 이용권을 그대로 두고, 다시 할 수 있다', async (_, respond) => {
    await buy();
    polar.intercept = answers(respond);
    expect(await codeOf(await refund())).toEqual([409, 'refund_failed']);
    expect(await me()).toMatchObject({ pass: {}, billing: { purchase: { status: 'paid' } } });
    polar.intercept = undefined;
    expect((await refund()).status).toBe(200);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
  });

  it.each([429, 500, 503])('%i이면 처리됐는지 모르므로 refunding으로 둔다', async (status) => {
    await buy();
    polar.intercept = answers(() => new Response('', { status }));
    expect(await codeOf(await refund())).toEqual([503, 'refund_unsure']);
    expect((await purchases())[0]!.status).toBe('refunding');
  });

  it('돌려줄 것이 남지 않은 주문은 요청하지 않고 끝낸다', async () => {
    const order = await buy();
    order.refundable_amount = 0;
    expect((await refund()).status).toBe(200);
    expect(polar.count('POST', '/v1/refunds/')).toBe(0);
    expect((await me()).pass).toBeNull();
  });

  it('Polar에서 전액 환불하면 웹훅이 끈다. 일부 환불은 그대로 둔다', async () => {
    const order = await buy();
    await refunded({ ...order, status: 'partially_refunded', refunded_amount: 100 });
    expect((await me()).pass).not.toBeNull();
    polar.refund(order);
    expect((await refunded(order)).status).toBe(202);
    expect((await me()).pass).toBeNull();
    await refunded(order);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
  });

  it('환불 웹훅이 결제보다 먼저 와도, 뒤에 온 결제가 켜지 않는다', async () => {
    const order = polar.pay((await checkout()).id);
    await refunded({ ...order, status: 'refunded', refundable_amount: 0 });
    await paid(order);
    expect(await passes()).toEqual([]);
    expect((await purchases())[0]!.status).toBe('refunded');
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
  });
});

describe('탈퇴', () => {
  /** 비밀번호를 확인한 뒤 탈퇴가 하는 일. 확인은 auth.test.ts에서 본다. */
  const leave = (email: string) => api.db.prepare('DELETE FROM users WHERE email = ?').bind(email).run();

  it('이용권은 지우고 결제 기록은 연결 없이 남긴다. 늦은 환불도 멈추지 않는다', async () => {
    const order = await buy();
    await api.db.prepare("UPDATE purchases SET status = 'refunding'").run();
    await leave('a@example.com');
    expect(await passes()).toEqual([]);
    expect(await purchases()).toMatchObject([{ user_id: null, status: 'refunding', order_id: order.id }]);
    polar.refund(order);
    expect((await refunded(order)).status).toBe(202);
    expect(await purchases()).toMatchObject([{ user_id: null, status: 'refunded' }]);
    expect(await counts()).toEqual({ pay: 1, refund: 1 });
  });

  it('탈퇴한 뒤에 온 결제는 이용권을 만들지 않고 로그에 남긴다', async () => {
    const order = polar.pay((await checkout()).id);
    await leave('a@example.com');
    expect((await paid(order)).status).toBe(202);
    expect(await passes()).toEqual([]);
    expect(await purchases()).toMatchObject([{ user_id: null, status: 'paid' }]);
    expect(JSON.stringify(logs)).toContain('탈퇴');
  });
});

describe('비밀 값', () => {
  it('로그와 응답에 토큰, 비밀 값, 결제 주소, 서명이 없다', async () => {
    const texts: string[] = [];
    const keep = async (res: Response) => void texts.push(await res.text());
    polar.loses = ({ path }) => path === '/v1/checkouts/';
    await keep(await post('checkout', a));
    polar.loses = undefined;
    const order = polar.pay((await checkout()).id);
    const event = polar.event('order.paid', { ...order, currency: 'usd' });
    await keep(await deliver(event));
    await keep(await deliver({ ...event, body: `${event.body} ` }));
    await keep(await paid(order));
    polar.loses = ({ path }) => path === '/v1/refunds/';
    await keep(await refund());
    await keep(await api.call('GET', '/api/me', { cookie: a }));
    expect(logs.length).toBeGreaterThan(0);
    const all = JSON.stringify(logs, (_, value) => (value instanceof Error ? `${value.message}${value.stack}` : value)) + texts.join('');
    for (const secret of [polar.token, polar.webhooks[0]!.secret, polar.checkouts.at(-1)!.url, event.headers['webhook-signature']!, order.id, 'buyer@polar.test']) {
      expect(all).not.toContain(secret);
    }
  });

  it('실제 환경의 주소가 서버 코드에 없다', () => {
    const code = readFileSync(new URL('../functions/_lib/billing/polar.ts', import.meta.url), 'utf8');
    expect(code).toContain("'https://sandbox-api.polar.sh'");
    expect(code).not.toMatch(/\/\/api\.polar\.sh/);
  });
});
