import { weekday } from '../kst';
import { type DateToken, MSG, type Unit } from './types';

// ── 넣지 않은 날짜 ────────────────────────────────────────────────────
//
// 읽은 날짜를 시험도 마감도 아니라고 보고 뺐을 때, 사용자가 확인할 수 있도록 원문 줄을 남긴다.

export interface LeftOut {
  line: number;
  /** 줄 안에서 날짜의 자리 */
  start: number;
  end: number;
}

const MAX = 120;

/** 날짜라고 부를 만한 것인가. 점수 비율일 수 있는 숫자와 "오늘 공지드립니다"의 오늘은 세지 않는다. */
function isDate(u: Unit, d: DateToken, kept: ReadonlySet<number>): boolean {
  const at = d.start - u.at;
  const word = u.text.slice(at, d.end - u.at);
  const until = /^[\u0001\s),]*까지/.test(u.rest.slice(d.end - u.at, d.end - u.at + 12));
  if (until) return true;
  if (/^(?:오늘|금일)/.test(word)) return false;
  if (d.issues.includes(MSG.loose) && /점수|만점|득점|평균|배점|출석/.test(u.rest.slice(Math.max(0, at - 40), at + 40))) return false;
  if (!d.weak) return true;
  // 요일만 적힌 말이 남긴 날짜의 요일과 같으면 같은 날을 가리킨다.
  if (d.date !== null) return !d.weekdays.some((w) => kept.has(w));
  return /[가-힣]/.test(word) && !/수업|시간/.test(word);
}

/** 읽은 날짜 가운데 단위에 남지 않은 것 */
export function leftOut(read: { u: Unit; dates: DateToken[] }[]): LeftOut[] {
  const kept = new Map<number, Set<number>>();
  for (const { u } of read) {
    if (u.dropped) continue;
    const days = kept.get(u.line) ?? new Set<number>();
    for (const d of u.dates) if (d.date !== null) days.add(weekday(d.date));
    kept.set(u.line, days);
  }
  const out: LeftOut[] = [];
  for (const { u, dates } of read) {
    const stay = new Set(u.dropped ? [] : u.dates);
    for (const d of dates) {
      if (!stay.has(d) && isDate(u, d, kept.get(u.line) ?? new Set())) out.push({ line: u.line, start: d.start, end: (d.to ?? d).end });
    }
  }
  return out;
}

/** 원문 줄을 다듬지 않고 돌려준다. 긴 줄은 날짜가 보이는 120자만 남긴다. */
export function skippedLines(source: string, left: LeftOut[]): string[] {
  if (left.length === 0) return [];
  // normalise.ts와 같은 자리에서 줄을 나눈다.
  const lines = source.split(/\r\n?|[\n\u2028\u2029\u000b\f]/);
  const out = new Set<string>();
  let line = -1;
  let shown = 0;
  for (const x of [...left].sort((a, b) => a.line - b.line || a.start - b.start)) {
    if (x.line !== line) {
      line = x.line;
      shown = 0;
    }
    if (x.end <= shown) continue;
    const raw = lines[x.line]!;
    const lead = raw.length - raw.trimStart().length;
    // 그림 문자 때문에 자리가 조금 어긋날 수 있어 앞뒤로 여유를 둔다.
    const from = x.end <= lead + MAX - 10 ? lead : Math.max(lead, x.start - 60);
    shown = from + MAX - 10;
    out.add(raw.slice(from, from + MAX).replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '').trim());
  }
  return [...out];
}
