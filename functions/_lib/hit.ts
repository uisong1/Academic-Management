import { HIT_NAMES, SOURCES } from '../../shared/hit';
import { kstNow } from '../../shared/kst';
import type { Env } from './env';
import { clientNetwork, noContent, readJson } from './http';
import { memoryLimit } from './limits';

export interface HitEnv extends Env {
  /** 빌드한 정적 파일. 실제로 있는 화면만 세려고 쓴다. */
  ASSETS: { fetch(input: string): Promise<Response> };
}

const MAX_BYTES = 512;
/** 하루에 이름(visit, view, demo) 하나를 세는 끝. 셋을 다 채워도 D1의 하루 쓰기 10만 줄 가운데 6만 줄이다. */
const DAY_LIMIT = 20_000;
/** 주소는 이 메모리에만 있고 어디에도 저장하지 않는다. 학교처럼 한 주소를 여럿이 쓰면 넘은 만큼 덜 세어진다. */
const tooFast = memoryLimit(30, 60_000);
/** 하루치를 다 센 이름. 그날은 DB에 더 묻지 않는다. */
const full = { day: '', names: new Set<string>() };
const oneOf = <T extends string>(list: readonly T[], value: unknown) => list.find((each) => each === value);

/** 날짜별 합계만 1 올린다. 브라우저 정보와 계정은 읽지 않고, 접속 주소는 너무 잦은 요청을 거르는 데만 쓰고 남기지 않는다. */
export async function countHit(request: Request, env: HitEnv, now: number): Promise<Response> {
  // 세지 못해도 화면에는 영향이 없도록 언제나 204로 답한다.
  try {
    const { origin } = new URL(request.url);
    if (request.headers.get('Origin') !== origin) return noContent();
    if (tooFast(clientNetwork(request), now) > 0) return noContent();
    const body = await readJson(request, MAX_BYTES);
    const name = oneOf(HIT_NAMES, body.name);
    const { path } = body;
    if (!name || typeof path !== 'string' || !/^\/(?:[a-z0-9-]+\/){0,3}$/.test(path)) return noContent();
    const { date: day } = kstNow(now);
    if (full.day === day && full.names.has(name)) return noContent();
    // 없는 주소를 보내 줄을 늘리지 못하게 한다.
    if ((await env.ASSETS.fetch(origin + path)).status !== 200) return noContent();
    const source = name === 'visit' ? (oneOf(SOURCES, body.source) ?? 'other') : '';
    const { meta } = await env.DB.prepare(
      `INSERT INTO daily_counts (day, name, path, source, is_test, count) SELECT ?1, ?2, ?3, ?4, ?5, 1
       WHERE (SELECT COALESCE(SUM(count), 0) FROM daily_counts WHERE day = ?1 AND name = ?2) < ?6
       ON CONFLICT DO UPDATE SET count = count + 1`,
    )
      .bind(day, name, path, source, body.test === true ? 1 : 0, DAY_LIMIT)
      .run();
    if (meta.changes === 0) {
      if (full.day !== day) full.names.clear();
      full.day = day;
      full.names.add(name);
    }
  } catch (error) {
    console.error('hit: 세지 못함', error);
  }
  return noContent();
}
