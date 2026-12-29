import { fromBase64Url, randomBytes, timingSafeEqual, toBase64Url } from '../crypto';

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (text: string): Bytes => new TextEncoder().encode(text);

/** 토큰에서 만든 AES 키. 토큰은 무작위로 만든 긴 값이라 느린 함수가 필요 없다. */
async function sealKey(token: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.importKey('raw', utf8(token), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8('polar webhook secret v1') },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** 웹훅 비밀 값을 DB에 둘 수 있게 암호화한다. 앞 12바이트가 iv다. */
export async function seal(token: string, secret: string): Promise<string> {
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(token), utf8(secret)));
  return `${toBase64Url(iv)}.${toBase64Url(sealed)}`;
}

/** 토큰이 바뀌었거나 값이 깨졌으면 null */
export async function unseal(token: string, value: string): Promise<string | null> {
  try {
    const [iv, sealed] = value.split('.').map(fromBase64Url);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv! }, await sealKey(token), sealed!);
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}

const TOLERANCE_SECONDS = 5 * 60;

function fromBase64(text: string): Bytes | null {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Standard Webhooks 서명. Polar는 비밀 값 글자 그대로나, base64를 푼 바이트를 키로 쓴다(공식 SDK와 같다). */
export async function isSigned(body: string, headers: Headers, secret: string, now: number): Promise<boolean> {
  const id = headers.get('webhook-id');
  const timestamp = Number(headers.get('webhook-timestamp') || NaN);
  const signatures = (headers.get('webhook-signature') ?? '')
    .split(' ')
    .filter((each) => each.startsWith('v1,'))
    .map((each) => each.slice(3));
  // 숫자가 아니면 비교가 거짓이라 함께 걸러진다.
  if (!secret || !id || signatures.length === 0 || !(Math.abs(now / 1000 - timestamp) <= TOLERANCE_SECONDS)) return false;

  const content = utf8(`${id}.${Math.floor(timestamp)}.${body}`);
  const decoded = fromBase64(secret.replace(/^whsec_/, ''));
  for (const raw of [utf8(secret), decoded]) {
    if (!raw?.length) continue;
    // 서명을 많이 붙여 보내도 계산은 키마다 한 번만 한다.
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const expected = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, content))));
    if (signatures.some((signature) => timingSafeEqual(signature, expected))) return true;
  }
  return false;
}
