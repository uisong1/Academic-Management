import { readFileSync, readdirSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';
import { handleApi } from '../../functions/_lib/app';
import { sha256Hex } from '../../functions/_lib/crypto';
import type { Env } from '../../functions/_lib/env';
import { PASS_DAYS } from '../../shared/types';

export const ORIGIN = 'https://app.test';

export const randomHex = (bytes = 32) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');

export interface CallOptions {
  /** 문자열과 스트림은 그대로, 나머지는 JSON으로 보낸다. */
  body?: unknown;
  cookie?: string;
  /** null이면 Origin 헤더를 보내지 않는다. */
  origin?: string | null;
  now?: number | (() => number);
  ip?: string;
  /** 더 보낼 헤더 */
  headers?: Record<string, string>;
}

export async function createTestApi() {
  const proxy = await getPlatformProxy<Record<string, unknown>>({ persist: false, remoteBindings: false });
  const env = { ...proxy.env } as unknown as Env;
  const db = env.DB;

  const dir = new URL('../../migrations/', import.meta.url);
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8').replace(/--.*$/gm, '');
    // 트리거는 안쪽에 세미콜론이 있어서 END까지 한 문장으로 본다.
    const statements = (sql.match(/\s*CREATE TRIGGER[\s\S]*?\nEND;|[^;]+;/g) ?? []).map((each) => each.trim());
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }

  function call(method: string, path: string, options: CallOptions = {}) {
    const { body, cookie, origin = ORIGIN, now, ip = '203.0.113.1' } = options;
    const headers = new Headers({ ...options.headers, 'CF-Connecting-IP': ip });
    if (origin !== null) headers.set('Origin', origin);
    if (cookie) headers.set('Cookie', cookie);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    const raw = body === undefined || typeof body === 'string' || body instanceof ReadableStream;
    const request = new Request(ORIGIN + path, {
      method,
      headers,
      body: raw ? (body as BodyInit | undefined) : JSON.stringify(body),
      // 스트림 본문에 필요하다.
      duplex: 'half',
    } as RequestInit);
    return handleApi(request, env, now);
  }

  async function addInvite() {
    const code = randomHex(16);
    await db
      .prepare('INSERT INTO signup_invites (code_hash, expires_at) VALUES (?, ?)')
      .bind(await sha256Hex(code), Date.now() + 60 * 60 * 1000)
      .run();
    return code;
  }

  async function signup(email: string) {
    const authKey = randomHex();
    const res = await call('POST', '/api/auth/signup', { body: { email, authKey, inviteCode: await addInvite() } });
    if (res.status !== 201) throw new Error(`가입 실패 ${res.status}: ${await res.text()}`);
    const { recoveryCode } = (await res.json()) as { recoveryCode: string };
    return { cookie: cookieOf(res), recoveryCode, authKey };
  }

  /** 시험 계정에 학기권 행을 넣는다. who는 사용자 번호나 이메일. */
  async function grantPass(
    who: string,
    { startsAt = Date.now() - 1000, endsAt = startsAt + PASS_DAYS * 86_400_000, revokedAt = null }:
      { startsAt?: number; endsAt?: number; revokedAt?: number | null } = {},
  ) {
    const { meta } = await db
      .prepare(
        `INSERT INTO passes (id, user_id, source, starts_at, ends_at, revoked_at, created_at)
         SELECT ?, id, 'test', ?, ?, ?, ? FROM users WHERE id = ?6 OR email = ?6`,
      )
      .bind(crypto.randomUUID(), startsAt, endsAt, revokedAt, startsAt, who)
      .run();
    if (!meta.changes) throw new Error(`학기권을 줄 사용자가 없어요: ${who}`);
  }

  return { env, db, call, addInvite, signup, grantPass, dispose: () => proxy.dispose() };
}

/** Set-Cookie에서 다음 요청에 실을 `이름=값` 부분만 꺼낸다. */
export const cookieOf = (res: Response) => (res.headers.get('Set-Cookie') ?? '').split(';')[0]!;
