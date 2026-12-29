export interface NewUser {
  id: string;
  email: string;
  salt: string;
  hash: string;
  recoveryHash: string;
  createdAt: number;
  /** 동의한 약관의 시행일. 초대 가입에는 남기지 않는다. */
  termsDate: string;
}

export interface NewSession {
  tokenHash: string;
  userId: string;
  pwHash: string;
  createdAt: number;
  expiresAt: number;
}

const INSERT_USER =
  'INSERT INTO users (id, email, pw_salt, pw_hash, recovery_hash, created_at, is_test, agreed_at, terms_date)';

const userValues = (u: NewUser) => [u.id, u.email, u.salt, u.hash, u.recoveryHash, u.createdAt];

/** 그 사이에 비밀번호가 바뀌었거나 사용자가 없으면 아무 행도 넣지 않는다. */
const sessionStatement = (db: D1Database, s: NewSession) =>
  db
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE id = ? AND pw_hash = ?',
    )
    .bind(s.tokenHash, s.createdAt, s.expiresAt, s.userId, s.pwHash);

/** 사용자와 첫 세션을 한 transaction으로 만든다. 약관에 동의한 때는 가입한 때다. */
export async function insertUser(db: D1Database, user: NewUser, session: NewSession): Promise<void> {
  await db.batch([
    db.prepare(`${INSERT_USER} VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`).bind(...userValues(user), user.createdAt, user.termsDate),
    sessionStatement(db, session),
  ]);
}

/** 초대 코드 사용, 시험 계정과 첫 세션 생성을 한 transaction으로 한다. 쓸 수 없는 코드면 false. */
export async function insertInvitedUser(
  db: D1Database,
  user: NewUser,
  session: NewSession,
  codeHash: string,
): Promise<boolean> {
  const usable = 'code_hash = ? AND used_at IS NULL AND expires_at > ?';
  const [inserted] = await db.batch([
    db
      .prepare(`${INSERT_USER} SELECT ?, ?, ?, ?, ?, ?, 1, NULL, NULL FROM signup_invites WHERE ${usable}`)
      .bind(...userValues(user), codeHash, user.createdAt),
    db
      .prepare(`UPDATE signup_invites SET used_at = ? WHERE ${usable} AND EXISTS (SELECT 1 FROM users WHERE id = ?)`)
      .bind(user.createdAt, codeHash, user.createdAt, user.id),
    sessionStatement(db, session),
  ]);
  return inserted!.meta.changes > 0;
}

export function findUserByEmail(db: D1Database, email: string) {
  return db
    .prepare('SELECT id, pw_salt, pw_hash, recovery_hash FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; pw_salt: string; pw_hash: string; recovery_hash: string }>();
}

/**
 * 복구 코드가 아직 그대로일 때만 비밀번호와 코드를 바꾸고, 모든 세션을 지운 뒤 새 세션을 만든다.
 * 같은 코드로 동시에 요청하면 하나만 true.
 */
export async function replaceCredentials(
  db: D1Database,
  userId: string,
  oldRecoveryHash: string,
  next: { salt: string; hash: string; recoveryHash: string },
  session: NewSession,
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .prepare('UPDATE users SET pw_salt = ?, pw_hash = ?, recovery_hash = ? WHERE id = ? AND recovery_hash = ?')
      .bind(next.salt, next.hash, next.recoveryHash, userId, oldRecoveryHash),
    db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND recovery_hash = ?)')
      .bind(userId, userId, next.recoveryHash),
    sessionStatement(db, session),
  ]);
  return updated!.meta.changes > 0;
}

/**
 * 로그인 세션을 만들면서 그 사용자의 만료된 세션을 지우고 최신 것만 남긴다.
 * 확인하는 사이에 비밀번호가 바뀌었다면 만들지 않고 false.
 */
export async function insertSession(db: D1Database, session: NewSession, keep: number): Promise<boolean> {
  const [, inserted] = await db.batch([
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(session.userId, session.createdAt),
    sessionStatement(db, session),
    db
      .prepare(
        `DELETE FROM sessions WHERE user_id = ?1 AND token_hash NOT IN
         (SELECT token_hash FROM sessions WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2)`,
      )
      .bind(session.userId, keep),
  ]);
  return inserted!.meta.changes > 0;
}

export async function findSessionUser(db: D1Database, tokenHash: string, now: number) {
  const user = await db
    .prepare(
      'SELECT u.id, u.email, u.is_test FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
    )
    .bind(tokenHash, now)
    .first<{ id: string; email: string; is_test: number }>();
  return user && { id: user.id, email: user.email, isTest: user.is_test === 1 };
}

/**
 * 아직 유효하고 renewBelow보다 먼저 끝나는 로그인만 expiresAt까지 늘린다. 한 문장이라 끝났거나 지워진 로그인은 되살아나지 않는다.
 * 처음 로그인한 때(created_at)부터 maxAge를 넘기지 않고, 더 늘릴 것이 없으면 쓰지 않는다.
 */
export async function extendSession(
  db: D1Database,
  tokenHash: string,
  now: number,
  renewBelow: number,
  expiresAt: number,
  maxAge: number,
): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE sessions SET expires_at = MIN(?1, created_at + ?5)
       WHERE token_hash = ?2 AND expires_at > ?3 AND expires_at < ?4 AND expires_at < MIN(?1, created_at + ?5)`,
    )
    .bind(expiresAt, tokenHash, now, renewBelow, maxAge)
    .run();
  return meta.changes > 0;
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

/**
 * 사용자를 지운다. 세션, 일정, 과목, 가져오기 기록, 알림 설정과 구독은 외래 키가 함께 지운다.
 * 결제 기록(purchases)은 계정과의 연결만 끊고 남긴다.
 * 그 이메일의 시도 횟수(attemptKeys)는 외래 키가 없으므로, 사용자가 없어졌을 때만 함께 지운다.
 * 확인하는 사이에 비밀번호가 바뀌었다면 아무것도 지우지 않고 false.
 */
export async function deleteUser(
  db: D1Database,
  userId: string,
  pwHash: string,
  attemptKeys: string[],
): Promise<boolean> {
  const [deleted] = await db.batch([
    db.prepare('DELETE FROM users WHERE id = ? AND pw_hash = ?').bind(userId, pwHash),
    ...attemptKeys.map((key) =>
      db
        .prepare('DELETE FROM auth_attempts WHERE key = ? AND NOT EXISTS (SELECT 1 FROM users WHERE id = ?)')
        .bind(key, userId),
    ),
  ]);
  return deleted!.meta.changes > 0;
}

/** 지난 창을 지우고, 횟수를 원자적으로 1 올린 뒤 올린 값과 그 창의 시작을 돌려준다. 한도를 다 썼으면 쓰지 않고 null. */
export async function addAttempt(
  db: D1Database,
  key: string,
  now: number,
  windowMs: number,
  limit: number,
): Promise<{ count: number; windowStart: number } | null> {
  const expired = now - windowMs;
  const [, upserted] = await db.batch<{ count: number; windowStart: number }>([
    db.prepare('DELETE FROM auth_attempts WHERE window_start <= ?').bind(expired),
    db
      .prepare(
        `INSERT INTO auth_attempts (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET count = count + 1 WHERE count < ? RETURNING count, window_start AS windowStart`,
      )
      .bind(key, now, limit),
  ]);
  return upserted!.results[0] ?? null;
}

/** 올렸던 그 창에서만 뺀다. 창이 새로 시작됐다면 남의 횟수를 빼지 않는다. */
export async function removeAttempt(db: D1Database, key: string, windowStart: number): Promise<void> {
  await db
    .prepare('UPDATE auth_attempts SET count = count - 1 WHERE key = ? AND window_start = ? AND count > 0')
    .bind(key, windowStart)
    .run();
}

export async function clearAttempts(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_attempts WHERE key = ?').bind(key).run();
}
