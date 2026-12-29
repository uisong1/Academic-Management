// 웹 푸시를 WebCrypto로 직접 보낸다. 본문 암호화는 RFC 8291(aes128gcm), 서버 확인 값은 RFC 8292(VAPID).
// 푸시 주소는 그 기기에 알림을 보낼 수 있는 비밀 값이라 로그에 남기지 않는다.
import { fromBase64Url, randomBytes, toBase64Url } from './crypto';
import type { Env } from './env';

type Bytes = Uint8Array<ArrayBuffer>;

export interface PushKeys {
  p256dh: string;
  auth: string;
}
export interface PushTarget {
  endpoint: string;
  keys: PushKeys;
}
/** gone은 없어진 구독, rejected는 다시 보내도 소용없는 거절, failed는 곧 나아질 수 있는 실패 */
export type PushResult = 'sent' | 'gone' | 'rejected' | 'failed';

export interface Vapid {
  publicKey: string;
  privateKey: CryptoKey;
  now: number;
  /** 푸시 서비스마다 한 번만 서명한다. */
  tokens: Map<string, Promise<string>>;
}

const SUBJECT = 'https://academic-management.pages.dev';
const TOKEN_SECONDS = 12 * 60 * 60;
/** 기기가 꺼져 있으면 푸시 서비스가 이 시간까지 들고 있다. 확인용 알림은 늦게 오면 쓸모가 없다. */
const DEFAULT_TTL = 10 * 60;
const TIMEOUT_MS = 5_000;
const MAX_ENDPOINT = 2048;
const RECORD_SIZE = 4096;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };

const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** 알려진 푸시 서비스의 주소만 받는다. 서버가 아무 곳에나 요청하게 만들 수 없어야 한다. */
export function isPushEndpoint(value: string): boolean {
  if (value.length > MAX_ENDPOINT || !URL.canParse(value)) return false;
  const { protocol, username, password, port, hostname } = new URL(value);
  return (
    protocol === 'https:' &&
    !username &&
    !password &&
    !port &&
    (hostname === 'fcm.googleapis.com' ||
      ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'].some((end) => hostname.endsWith(end)))
  );
}

/** 브라우저가 준 구독이 맞으면 그대로, 아니면 null. 키가 실제 곡선 위의 점인지도 본다. */
export async function readPushTarget(body: Record<string, unknown>): Promise<PushTarget | null> {
  const { endpoint } = body;
  const { p256dh, auth } = (body.keys ?? {}) as Record<string, unknown>;
  if (typeof endpoint !== 'string' || !isPushEndpoint(endpoint)) return null;
  // 65바이트와 16바이트를 채움 글자 없는 base64url로 쓴 길이다.
  if (typeof p256dh !== 'string' || !/^[\w-]{87}$/.test(p256dh)) return null;
  if (typeof auth !== 'string' || !/^[\w-]{22}$/.test(auth)) return null;
  try {
    await crypto.subtle.importKey('raw', fromBase64Url(p256dh), ECDH, false, []);
  } catch {
    return null;
  }
  return { endpoint, keys: { p256dh, auth } };
}

async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** salt와 serverKeys는 표준의 예시 값과 견주는 시험에서만 넣는다. */
export async function encryptPush(
  payload: string,
  { p256dh, auth }: PushKeys,
  fixed: { salt?: Bytes; serverKeys?: CryptoKeyPair } = {},
): Promise<Bytes> {
  const devicePublic = fromBase64Url(p256dh);
  const salt = fixed.salt ?? randomBytes(16);
  const keys = fixed.serverKeys ?? ((await crypto.subtle.generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair);
  const serverPublic = new Uint8Array((await crypto.subtle.exportKey('raw', keys.publicKey)) as ArrayBuffer);
  const deviceKey = await crypto.subtle.importKey('raw', devicePublic, ECDH, false, []);
  // workers-types는 이 칸을 $public이라고 적지만 실제 이름은 표준대로 public이다.
  const agreement = { name: 'ECDH', public: deviceKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const shared = new Uint8Array(await crypto.subtle.deriveBits(agreement, keys.privateKey, 256));

  const secret = await hkdf(fromBase64Url(auth), shared, concat(utf8('WebPush: info\0'), devicePublic, serverPublic), 32);
  const [key, iv] = await Promise.all([
    hkdf(salt, secret, utf8('Content-Encoding: aes128gcm\0'), 16),
    hkdf(salt, secret, utf8('Content-Encoding: nonce\0'), 12),
  ]);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  // 끝의 2는 마지막(이고 하나뿐인) 기록이라는 표시다.
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, concat(utf8(payload), Uint8Array.of(2)));

  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  return concat(header, serverPublic, new Uint8Array(sealed));
}

/** 키가 없거나 쓸 수 없으면 null. 그때 알림은 "준비 중"이다. */
export async function createVapid(
  { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: jwkText }: Pick<Env, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY'>,
  now: number,
): Promise<Vapid | null> {
  if (!publicKey || !jwkText) return null;
  try {
    const { kty, crv, x, y, d } = JSON.parse(jwkText) as JsonWebKey;
    const point = concat(Uint8Array.of(4), fromBase64Url(x!), fromBase64Url(y!));
    if (toBase64Url(point) !== publicKey) throw new Error('짝이 아닌 키');
    const privateKey = await crypto.subtle.importKey('jwk', { kty: kty!, crv, x, y, d }, ECDSA, false, ['sign']);
    return { publicKey, privateKey, now, tokens: new Map() };
  } catch {
    console.error('push: VAPID 키를 쓸 수 없음');
    return null;
  }
}

async function signToken({ privateKey, now }: Vapid, audience: string): Promise<string> {
  const part = (value: object) => toBase64Url(utf8(JSON.stringify(value)));
  const exp = Math.floor(now / 1000) + TOKEN_SECONDS;
  const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp, sub: SUBJECT })}`;
  return `${text}.${toBase64Url(new Uint8Array(await crypto.subtle.sign(ECDSA, privateKey, utf8(text))))}`;
}

function tokenFor(vapid: Vapid, endpoint: string): Promise<string> {
  const { origin } = new URL(endpoint);
  const token = vapid.tokens.get(origin) ?? signToken(vapid, origin);
  vapid.tokens.set(origin, token);
  return token;
}

function resultOf(status: number): PushResult {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  // 408은 시간 초과, 429는 너무 잦음이라 나중에는 될 수 있다.
  return status >= 400 && status < 500 && status !== 408 && status !== 429 ? 'rejected' : 'failed';
}

/** 던지지 않는다. ttl은 초. */
export async function sendPush(
  { endpoint, keys }: PushTarget,
  payload: string,
  vapid: Vapid,
  fetcher: typeof fetch = fetch,
  ttl = DEFAULT_TTL,
): Promise<PushResult> {
  if (!isPushEndpoint(endpoint)) return 'rejected';
  try {
    const [body, token] = await Promise.all([encryptPush(payload, keys), tokenFor(vapid, endpoint)]);
    const response = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `vapid t=${token}, k=${vapid.publicKey}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'high',
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result = resultOf(response.status);
    // 본문은 읽지 않는다. 닫지 못해도 이미 정해진 결과는 그대로다.
    response.body?.cancel().catch(() => {});
    if (result === 'rejected' || result === 'failed') console.error('push: 거절됨', response.status);
    return result;
  } catch (error) {
    // 오류 글에는 푸시 주소가 들어 있을 수 있어 종류만 남긴다.
    console.error('push: 전송 실패', error instanceof Error ? error.name : 'unknown');
  }
  return 'failed';
}
