export interface NewUser {
  id: string;
  email: string;
  salt: string;
  hash: string;
  recoveryHash: string;
  createdAt: number;
}

const INSERT_USER = 'INSERT INTO users (id, email, pw_salt, pw_hash, recovery_hash, created_at, is_test)';

const userValues = (u: NewUser) => [u.id, u.email, u.salt, u.hash, u.recoveryHash, u.createdAt];

export async function insertUser(db: D1Database, user: NewUser): Promise<void> {
  await db.prepare(`${INSERT_USER} VALUES (?, ?, ?, ?, ?, ?, 0)`).bind(...userValues(user)).run();
}

/** 초대 코드 사용과 시험 계정 생성을 한 transaction으로 한다. 쓸 수 없는 코드면 false. */
export async function insertInvitedUser(db: D1Database, user: NewUser, codeHash: string): Promise<boolean> {
  const usable = 'code_hash = ? AND used_at IS NULL AND expires_at > ?';
  const [inserted] = await db.batch([
    db
      .prepare(`${INSERT_USER} SELECT ?, ?, ?, ?, ?, ?, 1 FROM signup_invites WHERE ${usable}`)
      .bind(...userValues(user), codeHash, user.createdAt),
    db
      .prepare(`UPDATE signup_invites SET used_at = ? WHERE ${usable} AND EXISTS (SELECT 1 FROM users WHERE id = ?)`)
      .bind(user.createdAt, codeHash, user.createdAt, user.id),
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
 * 복구 코드가 아직 그대로일 때만 비밀번호와 코드를 바꾸고 모든 세션을 지운다.
 * 같은 코드로 동시에 요청하면 하나만 true.
 */
export async function replaceCredentials(
  db: D1Database,
  userId: string,
  oldRecoveryHash: string,
  next: { salt: string; hash: string; recoveryHash: string },
): Promise<boolean> {
  const [updated] = await db.batch([
    db
      .prepare('UPDATE users SET pw_salt = ?, pw_hash = ?, recovery_hash = ? WHERE id = ? AND recovery_hash = ?')
      .bind(next.salt, next.hash, next.recoveryHash, userId, oldRecoveryHash),
    db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND EXISTS (SELECT 1 FROM users WHERE id = ? AND recovery_hash = ?)')
      .bind(userId, userId, next.recoveryHash),
  ]);
  return updated!.meta.changes > 0;
}

/** 확인하는 사이에 비밀번호가 바뀌었다면 세션을 만들지 않는다. */
export async function insertSession(
  db: D1Database,
  session: { tokenHash: string; userId: string; pwHash: string; createdAt: number; expiresAt: number },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE id = ? AND pw_hash = ?',
    )
    .bind(session.tokenHash, session.createdAt, session.expiresAt, session.userId, session.pwHash)
    .run();
}

export function findSessionUser(db: D1Database, tokenHash: string, now: number) {
  return db
    .prepare(
      'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
    )
    .bind(tokenHash, now)
    .first<{ id: string; email: string }>();
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

/** 지난 창을 지우고, 횟수를 원자적으로 1 올린 뒤 올린 값을 돌려준다. */
export async function addAttempt(db: D1Database, key: string, now: number, windowMs: number): Promise<number> {
  const expired = now - windowMs;
  const [, upserted] = await db.batch<{ count: number }>([
    db.prepare('DELETE FROM auth_attempts WHERE window_start <= ?').bind(expired),
    db
      .prepare(
        `INSERT INTO auth_attempts (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count`,
      )
      .bind(key, now),
  ]);
  return upserted!.results[0]!.count;
}

export async function removeAttempt(db: D1Database, key: string): Promise<void> {
  await db.prepare('UPDATE auth_attempts SET count = count - 1 WHERE key = ?').bind(key).run();
}

export async function clearAttempts(db: D1Database, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_attempts WHERE key = ?').bind(key).run();
}
