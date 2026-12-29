import { toBase64Url } from '../../functions/_lib/crypto';
import type { Env } from '../../functions/_lib/env';
import { randomHex } from './api';

const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;
const bytes = (text: string) => new TextEncoder().encode(text);

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

const join = (...parts: Uint8Array[]) => new Uint8Array(parts.flatMap((part) => [...part]));

/** 브라우저 쪽 구독 하나. 받은 알림을 RFC 8291대로 풀 수 있다. */
export async function createDevice(endpoint = `https://fcm.googleapis.com/fcm/send/${randomHex(16)}`) {
  const pair = await crypto.subtle.generateKey(P256, true, ['deriveBits']);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));

  async function open(body: Uint8Array): Promise<string> {
    const salt = body.slice(0, 16);
    const length = body[20]!;
    const serverKey = body.slice(21, 21 + length);
    const shared = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: await crypto.subtle.importKey('raw', serverKey, P256, false, []) },
      pair.privateKey,
      256,
    );
    const ikm = await hkdf(auth, new Uint8Array(shared), join(bytes('WebPush: info\0'), publicKey, serverKey), 32);
    const key = await hkdf(salt, ikm, bytes('Content-Encoding: aes128gcm\0'), 16);
    const iv = await hkdf(salt, ikm, bytes('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, body.slice(21 + length)));
    if (plain.at(-1) !== 2) throw new Error('마지막 기록 표시가 없어요');
    return new TextDecoder().decode(plain.slice(0, -1));
  }

  return {
    endpoint,
    open,
    subscription: { endpoint, keys: { p256dh: toBase64Url(publicKey), auth: toBase64Url(auth) } },
  };
}
export type Device = Awaited<ReturnType<typeof createDevice>>;

/** 시험할 때마다 새로 만드는 서버 키 */
export async function vapidKeys(): Promise<Required<Pick<Env, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY'>>> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    VAPID_PUBLIC_KEY: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    VAPID_PRIVATE_KEY: JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)),
  };
}

export interface Sent {
  url: string;
  headers: Headers;
  body: Uint8Array;
  init: RequestInit;
}

/** 푸시 서비스 흉내. answer를 바꾸면 그 상태로 답한다. 던지면 연결 실패다. */
export function fakePushService() {
  const sent: Sent[] = [];
  const service = {
    sent,
    answer: (_url: string): number | Promise<number> => 201,
    fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const status = await service.answer(url);
      sent.push({ url, headers: new Headers(init.headers), body: init.body as Uint8Array, init });
      return new Response(null, { status, headers: status === 302 ? { Location: 'https://evil.test/' } : {} });
    }) as typeof fetch,
  };
  return service;
}
