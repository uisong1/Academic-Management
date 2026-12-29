import { addWrite } from './db/limits';
import type { Env } from './env';
import { ApiError } from './http';

const WRITE_LIMIT = 120;
const WRITE_WINDOW_MS = 10 * 60_000;
/** 계정 하나가 D1의 하루 쓰기 10만 줄을 다 쓰지 못하게 한다. 저장 한 번이 다섯 줄쯤이다. 하루는 그 한도처럼 UTC 0시(한국 오전 9시)에 바뀐다. */
const DAY_WRITE_LIMIT = 600;
const DAY_MS = 24 * 60 * 60_000;
const READ_LIMIT = 120;
const READ_WINDOW_MS = 60_000;

/**
 * 메모리로만 세는 제한. 넘었으면 다시 할 수 있을 때까지 남은 ms, 아니면 0을 준다.
 * 완전하지 않다. 서버 실행 공간(isolate)마다 따로 세고, 실행 공간이 새로 뜨면 0부터 센다.
 * 모든 키가 같은 창을 쓰고 창이 바뀌면 통째로 비워서, 키(접속 주소 등)는 새 창의 첫 요청이 올 때까지만 남는다.
 */
export function memoryLimit(limit: number, windowMs: number, maxKeys = 10_000) {
  const counts = new Map<string, number>();
  let current = -1;
  return (key: string, now: number): number => {
    const window = Math.floor(now / windowMs);
    if (window !== current) {
      counts.clear();
      current = window;
    }
    const count = counts.get(key) ?? 0;
    if (count >= limit) return (window + 1) * windowMs - now;
    // 메모리가 끝없이 늘지 않게, 가득 차면 새 키는 세지 않고 보낸다.
    if (count > 0 || counts.size < maxKeys) counts.set(key, count + 1);
    return 0;
  };
}

const readsOver = memoryLimit(READ_LIMIT, READ_WINDOW_MS);

const tooMany = (
  waitMs: number,
  message = `짧은 시간에 요청이 너무 많았어요. ${Math.max(1, Math.ceil(waitMs / 60_000))}분 뒤에 다시 해 주세요.`,
) =>
  new ApiError(
    429,
    'too_many_requests',
    message,
    { 'Retry-After': String(Math.max(1, Math.ceil(waitMs / 1000))) },
  );

/** 로그인을 확인한 뒤, 본문을 읽거나 일정을 찾기 전에 부른다. 넘었으면 429. */
export async function limitRequests(method: string, env: Env, userId: string, now: number): Promise<void> {
  if (method === 'GET' || method === 'HEAD') {
    const wait = readsOver(userId, now);
    if (wait > 0) throw tooMany(wait);
    return;
  }
  const windowStart = now - (now % WRITE_WINDOW_MS);
  const day = now - (now % DAY_MS);
  const spent = await addWrite(env.DB, userId, { day, dayLimit: DAY_WRITE_LIMIT, windowStart, windowLimit: WRITE_LIMIT });
  if (spent === 'day') throw tooMany(day + DAY_MS - now, '하루에 바꿀 수 있는 횟수를 다 썼어요. 오전 9시가 지나면 다시 할 수 있어요.');
  if (spent) throw tooMany(windowStart + WRITE_WINDOW_MS - now);
}
