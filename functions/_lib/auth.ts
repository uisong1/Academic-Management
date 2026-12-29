import { fromHex, hashRecoveryCode, newRecoveryCode, randomBytes, sha256Hex, timingSafeEqual, toHex } from './crypto';
import { LEGAL_DATE } from '../../shared/legal';
import * as db from './db/accounts';
import type { Env } from './env';
import { ApiError, clientNetwork, json, noContent, readJson } from './http';
import { limitRequests } from './limits';

const SESSION_SECONDS = 30 * 24 * 60 * 60;
/** 이보다 적게 남았을 때 앱을 열면 다시 30일로 늘린다. */
const RENEW_BELOW_SECONDS = 15 * 24 * 60 * 60;
/**
 * 처음 로그인한 때부터 이만큼 지나면 늘리지 않는다. 쿠키는 로그인할 때 한 번만, 이 기한으로 보낸다.
 * 언제 끝나는지는 DB의 expires_at이 정한다. 늘릴 때 쿠키를 다시 보내면, 늦게 도착한 응답이 그 사이에 새로 로그인한 쿠키를 덮을 수 있다.
 */
const MAX_LOGIN_SECONDS = 180 * 24 * 60 * 60;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const EMAIL_LIMIT = 10;
const IP_LIMIT = 30;
const MAX_SESSIONS = 20;
// 없는 이메일에도 같은 해시 계산과 비교를 하기 위한 값.
const DUMMY_SALT = '0'.repeat(32);
const DUMMY_HASH = '0'.repeat(64);

const badRequest = (message: string) => new ApiError(400, 'bad_request', message);
const signupClosed = () => new ApiError(403, 'signup_closed', '지금은 가입을 받지 않아요. 초대 코드가 있다면 코드와 이메일을 확인해 주세요.');
const badCredentials = () => new ApiError(401, 'bad_credentials', '이메일 또는 비밀번호가 맞지 않아요.');
const badRecovery = () => new ApiError(401, 'bad_recovery', '이메일 또는 복구 코드가 맞지 않아요.');

function readAuthKey(body: Record<string, unknown>): string {
  const { authKey } = body;
  if (typeof authKey !== 'string' || !/^[0-9a-f]{64}$/.test(authKey)) {
    throw badRequest('비밀번호를 다시 입력해 주세요.');
  }
  return authKey;
}

async function readCredentials(request: Request) {
  const body = await readJson(request);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest('이메일 주소를 확인해 주세요.');
  }
  return { body, email, authKey: readAuthKey(body) };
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

type AttemptKind = 'login' | 'reset' | 'signup';

/** 이메일로 세는 횟수의 키. 종류마다 따로 센다. */
const emailKey = (kind: AttemptKind, email: string) => sha256Hex(`${kind}:${email}`);

/** 횟수를 먼저 올리고, 한도를 다 썼으면 올리지 않고 429. */
async function countAttempt(env: Env, key: string, limit: number, now: number) {
  const attempt = await db.addAttempt(env.DB, key, now, ATTEMPT_WINDOW_MS, limit);
  if (!attempt) {
    throw new ApiError(429, 'too_many_attempts', '시도가 너무 많아요. 15분 뒤에 다시 해 주세요.');
  }
  return { key, windowStart: attempt.windowStart };
}

/** 가입, 로그인, 복구를 따로 센다. 한쪽이 막혀도 다른 쪽은 된다. */
const countIp = async (request: Request, env: Env, kind: AttemptKind, now: number) =>
  countAttempt(env, await sha256Hex(`ip:${kind}:${clientNetwork(request)}`), IP_LIMIT, now);

/** 곁일(시도 횟수와 앞 로그인 정리, 로그인 연장)은 실패해도 하던 일(새 복구 코드 전달 등)을 막지 않는다. */
async function bestEffort(cleanup: () => Promise<void>) {
  try {
    await cleanup();
  } catch (error) {
    console.error('auth: 곁일 실패', error);
  }
}

/**
 * 비밀 값을 확인하기 전에 부른다. 로그인과 복구는 이메일 횟수를 따로 센다.
 * 확인에 성공하면 돌려준 함수를 불러 이번 시도를 실패 횟수에서 뺀다.
 */
async function limitAttempts(request: Request, env: Env, kind: 'login' | 'reset', email: string, now: number) {
  // IP를 먼저 막아야, 막힌 곳에서 남의 이메일 횟수까지 올리지 못한다.
  const ip = await countIp(request, env, kind, now);
  const mail = await countAttempt(env, await emailKey(kind, email), EMAIL_LIMIT, now);
  return () =>
    bestEffort(async () => {
      await db.clearAttempts(env.DB, mail.key);
      await db.removeAttempt(env.DB, ip.key, ip.windowStart);
    });
}

const sessionCookie = (token: string, maxAge: number) =>
  `__Host-session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

/** DB에 넣을 세션 행과, 넣는 데 성공했을 때 보낼 쿠키를 만든다. */
async function newSession(userId: string, pwHash: string, now: number) {
  const token = toHex(randomBytes(32));
  const row = {
    tokenHash: await sha256Hex(token),
    userId,
    pwHash,
    createdAt: now,
    expiresAt: now + SESSION_SECONDS * 1000,
  };
  const headers: HeadersInit = { 'Set-Cookie': sessionCookie(token, MAX_LOGIN_SECONDS) };
  return { row, headers };
}

const sessionToken = (request: Request) =>
  /(?:^|;\s*)__Host-session=([0-9a-f]{64})(?:;|$)/.exec(request.headers.get('Cookie') ?? '')?.[1];

/** 로그인만 확인한다. session은 이 로그인을 가리키는 토큰의 해시 */
async function findUser(
  request: Request,
  env: Env,
  now: number,
): Promise<{ id: string; email: string; isTest: boolean; session: string }> {
  const token = sessionToken(request);
  const session = token && (await sha256Hex(token));
  const user = session ? await db.findSessionUser(env.DB, session, now) : null;
  if (!session || !user) throw new ApiError(401, 'unauthenticated', '로그인이 필요해요.');
  return { ...user, session };
}

/** 로그인을 확인하고 그 계정의 요청 횟수를 센다. */
export async function requireUser(request: Request, env: Env, now: number) {
  const user = await findUser(request, env, now);
  await limitRequests(request.method, env, user.id, now);
  return user;
}

/**
 * 곧 끝날 로그인을 늘린다. 쿠키는 그대로 쓰고, 알림도 로그인과 함께 이어진다.
 * 늘리지 못해도 하던 요청은 그대로 된다.
 */
export const renewSession = (env: Env, session: string, now: number) =>
  bestEffort(async () => {
    const renewBelow = now + RENEW_BELOW_SECONDS * 1000;
    await db.extendSession(env.DB, session, now, renewBelow, now + SESSION_SECONDS * 1000, MAX_LOGIN_SECONDS * 1000);
  });

/**
 * 새 쿠키로 덮어써서 이 브라우저가 더는 쓰지 못하는 앞 로그인을 끝낸다.
 * 남겨 두면 다른 계정으로 바꾼 기기에 앞 사람의 알림이 계속 간다.
 */
const endReplacedSession = (request: Request, env: Env) =>
  bestEffort(async () => {
    const token = sessionToken(request);
    if (token) await db.deleteSession(env.DB, await sha256Hex(token));
  });

export async function signup(request: Request, env: Env, clock: () => number): Promise<Response> {
  const { body, email, authKey } = await readCredentials(request);
  const now = clock();
  const open = env.SIGNUP_OPEN === 'true';
  const inviteCode = typeof body.inviteCode === 'string' ? body.inviteCode.trim() : '';
  // 닫혀 있을 때는 초대받은 시험 계정(@example.com)만 만든다.
  if (!open && (!inviteCode || !email.endsWith('@example.com'))) throw signupClosed();
  if (open && (body.agreeTerms !== true || body.over14 !== true)) {
    throw new ApiError(400, 'consent_required', '이용약관 동의와 만 14세 이상 확인에 모두 표시해 주세요.');
  }
  // 가입은 성공한 것까지 모두 IP 횟수에 남긴다.
  await countIp(request, env, 'signup', now);
  const invite = open ? undefined : await countAttempt(env, await emailKey('signup', email), EMAIL_LIMIT, now);

  const password = await newPassword(authKey);
  const user = { id: crypto.randomUUID(), email, createdAt: now, termsDate: LEGAL_DATE, ...password };
  const session = await newSession(user.id, user.hash, now);
  try {
    if (!invite) await db.insertUser(env.DB, user, session.row);
    else if (!(await db.insertInvitedUser(env.DB, user, session.row, await sha256Hex(inviteCode)))) {
      throw signupClosed();
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: users.email')) {
      throw new ApiError(409, 'email_taken', '이미 가입한 이메일이에요.');
    }
    throw error;
  }
  if (invite) await bestEffort(() => db.clearAttempts(env.DB, invite.key));
  await endReplacedSession(request, env);

  return json({ user: { email }, recoveryCode: password.recoveryCode }, 201, session.headers);
}

export async function login(request: Request, env: Env, clock: () => number): Promise<Response> {
  const { email, authKey } = await readCredentials(request);
  const now = clock();
  const succeeded = await limitAttempts(request, env, 'login', email, now);

  const user = await db.findUserByEmail(env.DB, email);
  const hash = await hashAuthKey(user?.pw_salt ?? DUMMY_SALT, authKey);
  const matches = timingSafeEqual(hash, user?.pw_hash ?? DUMMY_HASH);
  if (!user || !matches) throw badCredentials();
  const session = await newSession(user.id, hash, now);
  if (!(await db.insertSession(env.DB, session.row, MAX_SESSIONS))) throw badCredentials();
  await succeeded();
  await endReplacedSession(request, env);

  return json({ user: { email } }, 200, session.headers);
}

export async function reset(request: Request, env: Env, clock: () => number): Promise<Response> {
  const { body, email, authKey } = await readCredentials(request);
  if (typeof body.recoveryCode !== 'string') throw badRequest('복구 코드를 입력해 주세요.');
  const now = clock();
  const succeeded = await limitAttempts(request, env, 'reset', email, now);

  const user = await db.findUserByEmail(env.DB, email);
  const given = await hashRecoveryCode(body.recoveryCode);
  const matches = timingSafeEqual(given, user?.recovery_hash ?? DUMMY_HASH);
  if (!user || !matches) throw badRecovery();

  const password = await newPassword(authKey);
  const session = await newSession(user.id, password.hash, now);
  if (!(await db.replaceCredentials(env.DB, user.id, given, password, session.row))) throw badRecovery();
  await succeeded();
  // 새 비밀번호로 바로 들어갈 수 있게 로그인 실패 횟수도 지운다.
  await bestEffort(async () => db.clearAttempts(env.DB, await emailKey('login', email)));
  await endReplacedSession(request, env);

  return json({ user: { email }, recoveryCode: password.recoveryCode }, 200, session.headers);
}

const expireSession = () => noContent({ 'Set-Cookie': sessionCookie('', 0) });

export async function logout(request: Request, env: Env): Promise<Response> {
  const token = sessionToken(request);
  if (token) await db.deleteSession(env.DB, await sha256Hex(token));
  return expireSession();
}

/** 비밀번호를 다시 확인한다. 같은 비밀 값이므로 로그인과 실패 횟수를 함께 센다. 쓰기 횟수로는 막지 않는다. */
export async function deleteAccount(request: Request, env: Env, clock: () => number): Promise<Response> {
  const { id, email } = await findUser(request, env, clock());
  const authKey = readAuthKey(await readJson(request));
  const succeeded = await limitAttempts(request, env, 'login', email, clock());

  const user = await db.findUserByEmail(env.DB, email);
  const hash = await hashAuthKey(user?.pw_salt ?? DUMMY_SALT, authKey);
  const matches = timingSafeEqual(hash, user?.pw_hash ?? DUMMY_HASH);
  const keys = await Promise.all((['login', 'reset', 'signup'] as const).map((kind) => emailKey(kind, email)));
  if (user?.id !== id || !matches || !(await db.deleteUser(env.DB, id, hash, keys))) throw badCredentials();
  await succeeded();

  return expireSession();
}
