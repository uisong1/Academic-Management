// 방문을 셀 때 브라우저가 보내는 값. 사람을 알아볼 수 있는 값은 넣지 않는다.
export const HIT_NAMES = ['visit', 'view', 'demo'] as const;
export type HitName = (typeof HIT_NAMES)[number];

/** 어디서 왔는지는 아래 이름 가운데 하나로만 남긴다. 전체 주소는 보내지 않는다. */
export const SOURCES = ['direct', 'google', 'naver', 'daum', 'bing', 'kakao', 'everytime', 'instagram', 'other'] as const;
export type Source = (typeof SOURCES)[number];

const HOSTS: [RegExp, Source][] = [
  [/(^|\.)google\.[a-z.]+$/, 'google'],
  [/(^|\.)naver\.com$/, 'naver'],
  [/(^|\.)daum\.net$/, 'daum'],
  [/(^|\.)bing\.com$/, 'bing'],
  [/(^|\.)kakao(talk)?\.com$/, 'kakao'],
  [/(^|\.)everytime\.kr$/, 'everytime'],
  [/(^|\.)instagram\.com$/, 'instagram'],
];

/** 앱 안에서 열면 이전 주소가 비는 일이 많아 `?from=everytime`처럼 붙인 이름을 먼저 본다. */
export function sourceOf(referrer: string, from: string | null, ownHost: string): Source {
  const named = SOURCES.find((source) => source === from);
  if (named) return named;
  let host: string;
  try {
    host = new URL(referrer).hostname;
  } catch {
    return 'direct';
  }
  if (host === ownHost) return 'direct';
  return HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? 'other';
}
