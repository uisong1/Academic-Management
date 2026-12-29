import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVapid, encryptPush, isPushEndpoint, sendPush, type Vapid } from '../functions/_lib/webpush';
import { fromBase64Url, toBase64Url } from '../functions/_lib/crypto';
import { createDevice, fakePushService, vapidKeys } from './helpers/push';

const NOW = Date.parse('2027-04-19T06:00:00Z');

let keys: Awaited<ReturnType<typeof vapidKeys>>;
let vapid: Vapid;
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  keys = await vapidKeys();
  vapid = (await createVapid(keys, NOW))!;
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

// RFC 8291 5절과 부록 A에 실린 공개 예시 값
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  serverPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  serverPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

describe('본문 암호화', () => {
  it('RFC 8291 예시와 똑같은 암호문을 만든다', async () => {
    const point = fromBase64Url(RFC.serverPublic);
    const [x, y] = [toBase64Url(point.slice(1, 33)), toBase64Url(point.slice(33))];
    const algorithm = { name: 'ECDH', namedCurve: 'P-256' };
    const publicKey = await crypto.subtle.importKey('raw', point, algorithm, true, []);
    const privateKey = await crypto.subtle.importKey(
      'jwk', { kty: 'EC', crv: 'P-256', x, y, d: RFC.serverPrivate }, algorithm, false, ['deriveBits'],
    );
    const body = await encryptPush(RFC.plaintext, RFC, { salt: fromBase64Url(RFC.salt), serverKeys: { publicKey, privateKey } });
    expect(toBase64Url(body)).toBe(RFC.message);
  });

  it('보낼 때마다 소금과 키가 다르고, 받는 기기만 풀 수 있다', async () => {
    const device = await createDevice();
    const [a, b] = [await encryptPush('알림', device.subscription.keys), await encryptPush('알림', device.subscription.keys)];
    expect(a.slice(0, 16)).not.toEqual(b.slice(0, 16));
    expect(a.slice(21, 86)).not.toEqual(b.slice(21, 86));
    expect([await device.open(a), await device.open(b)]).toEqual(['알림', '알림']);
    await expect((await createDevice()).open(a)).rejects.toThrow();
  });
});

describe('서버 확인 값(VAPID)', () => {
  const decode = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));

  it('aud, exp, sub이 맞고 공개 키로 서명이 확인된다', async () => {
    const service = fakePushService();
    const device = await createDevice('https://web.push.apple.com/abc?x=1');
    expect(await sendPush(device.subscription, '{}', vapid, service.fetch)).toBe('sent');
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(service.sent[0]!.headers.get('Authorization')!)!;
    expect(k).toBe(keys.VAPID_PUBLIC_KEY);
    const [head, claims, signature] = token!.split('.') as [string, string, string];
    expect(decode(head)).toEqual({ typ: 'JWT', alg: 'ES256' });
    const { aud, exp, sub } = decode(claims);
    expect([aud, sub]).toEqual(['https://web.push.apple.com', 'https://academic-management.pages.dev']);
    expect(exp).toBeGreaterThan(NOW / 1000);
    expect(exp).toBeLessThanOrEqual(NOW / 1000 + 86_400);
    const key = await crypto.subtle.importKey('raw', fromBase64Url(k!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const signed = new TextEncoder().encode(`${head}.${claims}`);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromBase64Url(signature), signed)).toBe(true);
  });

  it('같은 서비스에는 서명을 한 번만 하고, 다른 서비스에는 따로 한다', async () => {
    const service = fakePushService();
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const urls = ['https://fcm.googleapis.com/a', 'https://fcm.googleapis.com/b', 'https://web.push.apple.com/c'];
    await Promise.all(urls.map(async (url) => sendPush((await createDevice(url)).subscription, '{}', vapid, service.fetch)));
    expect(sign).toHaveBeenCalledTimes(2);
    sign.mockRestore();
    expect(new Set(service.sent.map(({ headers }) => headers.get('Authorization'))).size).toBe(2);
  });

  it('키가 없거나, 깨졌거나, 서로 짝이 아니면 쓰지 않고 키를 로그에 남기지 않는다', async () => {
    const other = await vapidKeys();
    for (const env of [
      {},
      { ...keys, VAPID_PRIVATE_KEY: undefined },
      { ...keys, VAPID_PUBLIC_KEY: '' },
      { ...keys, VAPID_PRIVATE_KEY: 'not json' },
      { ...keys, VAPID_PUBLIC_KEY: other.VAPID_PUBLIC_KEY },
    ]) {
      expect(await createVapid(env, NOW)).toBeNull();
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain(JSON.parse(keys.VAPID_PRIVATE_KEY).d);
  });
});

describe('보내기', () => {
  it('암호문과 필요한 헤더를 보내고, 다른 주소로 따라가지 않으며, 시간 제한이 있다', async () => {
    const service = fakePushService();
    const device = await createDevice();
    expect(await sendPush(device.subscription, '안녕', vapid, service.fetch, 3600)).toBe('sent');
    const [{ url, headers, body, init }] = service.sent as [(typeof service.sent)[0]];
    expect(url).toBe(device.endpoint);
    expect(Object.fromEntries(headers)).toMatchObject({
      'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '3600', urgency: 'high',
    });
    expect(await device.open(body)).toBe('안녕');
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([[201, 'sent'], [200, 'sent'], [404, 'gone'], [410, 'gone'], [302, 'failed'], [408, 'failed'], [429, 'failed'], [500, 'failed'],
    [400, 'rejected'], [401, 'rejected'], [403, 'rejected'], [413, 'rejected']])(
    '%i을 받으면 %s', async (status, result) => {
      const service = fakePushService();
      service.answer = () => status;
      const device = await createDevice();
      expect(await sendPush(device.subscription, '{}', vapid, service.fetch)).toBe(result);
      expect(service.sent).toHaveLength(1);
      expect(JSON.stringify(log.mock.calls)).not.toContain('fcm.googleapis');
    },
  );

  it.each([[201, 'sent'], [410, 'gone'], [403, 'rejected'], [500, 'failed']])(
    '%i을 받은 뒤 본문을 닫지 못해도 %s이다', async (status, result) => {
      const body = () => new ReadableStream({ cancel() { throw new TypeError('닫지 못함'); } });
      const fetcher = (async () => new Response(body(), { status })) as unknown as typeof fetch;
      expect(await sendPush((await createDevice()).subscription, '{}', vapid, fetcher)).toBe(result);
    },
  );

  it('연결이 끊겨도 던지지 않고, 로그에 주소를 남기지 않는다', async () => {
    const device = await createDevice();
    const broken = (async () => { throw new TypeError(`fetch failed: ${device.endpoint}`); }) as unknown as typeof fetch;
    expect(await sendPush(device.subscription, '{}', vapid, broken)).toBe('failed');
    expect(JSON.stringify(log.mock.calls, (_, value) => (value instanceof Error ? value.message : value))).not.toContain('fcm.googleapis');
  });

  it('허용하지 않은 주소로는 요청하지 않는다', async () => {
    const service = fakePushService();
    const device = await createDevice('https://evil.test/push');
    expect(await sendPush(device.subscription, '{}', vapid, service.fetch)).toBe('rejected');
    expect(service.sent).toEqual([]);
  });
});

describe('푸시 주소', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://web.push.apple.com/QAbc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-pn1p.notify.windows.com/w/?token=abc',
  ])('받는다: %s', (url) => expect(isPushEndpoint(url)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/a',
    'https://user:pw@fcm.googleapis.com/a',
    'https://user@fcm.googleapis.com/a',
    'https://fcm.googleapis.com:8443/a',
    'https://fcm.googleapis.com.evil.test/a',
    'https://evilfcm.googleapis.com/a',
    'https://a.fcm.googleapis.com/a',
    'https://push.apple.com.evil.test/a',
    'https://evilpush.apple.com/a',
    'https://notify.windows.com/a',
    'https://evil.test/?fcm.googleapis.com',
    'https://evil.test#.push.apple.com',
    'https://localhost/a',
    'https://127.0.0.1/a',
    `https://fcm.googleapis.com/${'a'.repeat(2048)}`,
    'fcm.googleapis.com/a',
    '',
  ])('받지 않는다: %s', (url) => expect(isPushEndpoint(url)).toBe(false));
});
