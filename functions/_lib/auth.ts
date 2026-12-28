import { fromHex, hashRecoveryCode, newRecoveryCode, randomBytes, sha256Hex, timingSafeEqual, toHex } from './crypto';
import * as db from './db/accounts';
import type { Env } from './env';
import { ApiError, json, readJson } from './http';

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_LIMIT = 10;
const IP_LIMIT = 30;
// 없는 이메일에도 같은 해시 계산과 비교를 하기 위한 값.
const DUMMY_SALT = '0'.repeat(32);
const DUMMY_HASH = '0'.repeat(64);

const badRequest = (message: string) => new ApiError(400, 'bad_request', message);
const signupClosed = () => new ApiError(403, 'signup_closed', '지금은 가입을 받지 않고 있어요.');
const badCredentials = () => new ApiError(401, 'bad_credentials', '이메일 또는 비밀번호가 맞지 않아요.');
const badRecovery = () => new ApiError(401, 'bad_recovery', '이메일 또는 복구 코드가 맞지 않아요.');

async function readCredentials(request: Request) {
  const body = await readJson(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest('이메일 주소를 확인해 주세요.');
  }
  const { authKey } = body;
  if (typeof authKey !== 'string' || !/^[0-9a-f]{64}$/.test(authKey)) {
    throw badRequest('비밀번호를 다시 입력해 주세요.');
  }
  return { body, email, authKey };
}

const hashAuthKey = (salt: string, authKey: string) => sha256Hex(fromHex(salt + authKey));

async function newPassword(authKey: string) {
  const salt = toHex(randomBytes(16));
  const recoveryCode = newRecoveryCode();
  return {
    salt,
    hash: await hashAuthKey(salt, authKey),
    recoveryCode,
    recoveryHash: await hashRecoveryCode(recoveryCode),
  };
}

/**
 * 비밀 값을 확인하기 전에 먼저 횟수를 올리고, 한도를 넘으면 429.
 * 확인에 성공하면 돌려준 함수를 불러 이번 시도를 실패 횟수에서 뺀다.
 */
async function limitAttempts(request: Request, env: Env, email: string, now: number) {
  const count = async (value: string, limit: number) => {
    const key = await sha256Hex(value);
    if ((await db.addAttempt(env.DB, key, now, ATTEMPT_WINDOW_MS)) > limit) {
      throw new ApiError(429, 'too_many_attempts', '시도가 너무 많아요. 15분 뒤에 다시 해 주세요.');
    }
    return key;
  };
  // IP를 먼저 막아야, 막힌 곳에서 남의 이메일 횟수까지 올리지 못한다.
  const ipKey = await count(`ip:${request.headers.get('CF-Connecting-IP') ?? ''}`, IP_LIMIT);
  const emailKey = await count(`email:${email}`, EMAIL_LIMIT);
  return async () => {
    await db.clearAttempts(env.DB, emailKey);
    await db.removeAttempt(env.DB, ipKey);
  };
}

const sessionCookie = (token: string, maxAge: number) =>
  `__Host-session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

async function startSession(env: Env, userId: string, pwHash: string, now: number): Promise<HeadersInit> {
  const token = toHex(randomBytes(32));
  await db.insertSession(env.DB, {
    tokenHash: await sha256Hex(token),
    userId,
    pwHash,
    createdAt: now,
    expiresAt: now + SESSION_SECONDS * 1000,
  });
  return { 'Set-Cookie': sessionCookie(token, SESSION_SECONDS) };
}

const sessionToken = (request: Request) =>
  /(?:^|;\s*)__Host-session=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('Cookie') ?? '')?.[1];

export async function requireUser(request: Request, env: Env, now: number): Promise<{ id: string; email: string }> {
  const token = sessionToken(request);
  const user = token ? await db.findSessionUser(env.DB, await sha256Hex(token), now) : null;
  if (!user) throw new ApiError(401, 'unauthenticated', '로그인이 필요해요.');
  return user;
}

export async function signup(request: Request, env: Env, now: number): Promise<Response> {
  const { body, email, authKey } = await readCredentials(request);
  const open = env.SIGNUP_OPEN === 'true';
  const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
  // 닫혀 있을 때는 초대받은 시험 계정(@example.com)만 만든다.
  if (!open && (!inviteCode || !email.endsWith('@example.com'))) throw signupClosed();
  const succeeded = open ? undefined : await limitAttempts(request, env, email, now);

  const password = await newPassword(authKey);
  const user = { id: crypto.randomUUID(), email, createdAt: now, ...password };
  try {
    if (open) await db.insertUser(env.DB, user);
    else if (!(await db.insertInvitedUser(env.DB, user, await sha256Hex(inviteCode)))) throw signupClosed();
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: users.email')) {
      throw new ApiError(409, 'email_taken', '이미 가입한 이메일이에요.');
    }
    throw error;
  }
  await succeeded?.();

  const headers = await startSession(env, user.id, user.hash, now);
  return json({ user: { email }, recoveryCode: password.recoveryCode }, 201, headers);
}

export async function login(request: Request, env: Env, now: number): Promise<Response> {
  const { email, authKey } = await readCredentials(request);
  const succeeded = await limitAttempts(request, env, email, now);

  const user = await db.findUserByEmail(env.DB, email);
  const hash = await hashAuthKey(user?.pw_salt ?? DUMMY_SALT, authKey);
  const matches = timingSafeEqual(hash, user?.pw_hash ?? DUMMY_HASH);
  if (!user || !matches) throw badCredentials();
  await succeeded();

  return json({ user: { email } }, 200, await startSession(env, user.id, hash, now));
}

export async function reset(request: Request, env: Env, now: number): Promise<Response> {
  const { body, email, authKey } = await readCredentials(request);
  if (typeof body.recoveryCode !== 'string') throw badRequest('복구 코드를 입력해 주세요.');
  const succeeded = await limitAttempts(request, env, email, now);

  const user = await db.findUserByEmail(env.DB, email);
  const given = await hashRecoveryCode(body.recoveryCode);
  const matches = timingSafeEqual(given, user?.recovery_hash ?? DUMMY_HASH);
  if (!user || !matches) throw badRecovery();

  const password = await newPassword(authKey);
  if (!(await db.replaceCredentials(env.DB, user.id, given, password))) throw badRecovery();
  await succeeded();

  const headers = await startSession(env, user.id, password.hash, now);
  return json({ user: { email }, recoveryCode: password.recoveryCode }, 200, headers);
}

export async function logout(request: Request, env: Env): Promise<Response> {
  const token = sessionToken(request);
  if (token) await db.deleteSession(env.DB, await sha256Hex(token));
  return new Response(null, {
    status: 204,
    headers: { 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie('', 0) },
  });
}

export async function me(request: Request, env: Env, now: number): Promise<Response> {
  const { email } = await requireUser(request, env, now);
  return json({ user: { email } });
}
