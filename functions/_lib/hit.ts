import { HIT_NAMES, SOURCES } from '../../shared/hit';
import { kstNow } from '../../shared/kst';
import type { Env } from './env';
import { noContent, readJson } from './http';

export interface HitEnv extends Env {
  /** 빌드한 정적 파일. 실제로 있는 화면만 세려고 쓴다. */
  ASSETS: { fetch(input: string): Promise<Response> };
}

const MAX_BYTES = 512;
const oneOf = <T extends string>(list: readonly T[], value: unknown) => list.find((each) => each === value);

/** 날짜별 합계만 1 올린다. 접속 주소, 브라우저 정보, 계정은 읽지도 남기지도 않는다. */
export async function countHit(request: Request, env: HitEnv, now: number): Promise<Response> {
  // 세지 못해도 화면에는 영향이 없도록 언제나 204로 답한다.
  try {
    const { origin } = new URL(request.url);
    if (request.headers.get('Origin') !== origin) return noContent();
    const body = await readJson(request, MAX_BYTES);
    const name = oneOf(HIT_NAMES, body.name);
    const { path } = body;
    if (!name || typeof path !== 'string' || !/^\/(?:[a-z0-9-]+\/){0,3}$/.test(path)) return noContent();
    // 없는 주소를 보내 줄을 늘리지 못하게 한다.
    if ((await env.ASSETS.fetch(origin + path)).status !== 200) return noContent();
    const source = name === 'visit' ? (oneOf(SOURCES, body.source) ?? 'other') : '';
    await env.DB.prepare(
      `INSERT INTO daily_counts (day, name, path, source, is_test, count) VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT DO UPDATE SET count = count + 1`,
    )
      .bind(kstNow(now).date, name, path, source, body.test === true ? 1 : 0)
      .run();
  } catch (error) {
    console.error('hit: 세지 못함', error);
  }
  return noContent();
}
