export type Kind = 'exam' | 'assignment';

export interface Candidate {
  kind: Kind;
  title: string;
  date: string | null;
  time: string | null;
  place: string;
  scope: string;
  submitMethod: string;
  checks: string[];
}

export const MSG = {
  noDate: '날짜를 정확히 읽지 못했어요. 직접 골라 주세요.',
  invalid: '달력에 없는 날짜예요. 원문을 확인해 주세요.',
  dayOfWeek: '날짜와 요일이 서로 달라요.',
  relative: '공지를 쓴 날에 따라 날짜가 달라질 수 있어요.',
  noMonth: '몇 월인지 적혀 있지 않아 가까운 날짜로 채웠어요.',
  nextYear: '올해 날짜가 이미 지나 이듬해로 읽었어요. 연도를 확인해 주세요.',
  far: '오늘부터 180일보다 먼 날짜예요. 연도를 확인해 주세요.',
  past: '이미 지난 날짜예요.',
  otherYear: '글에 다른 연도가 적혀 있어요. 지난 공지인지 확인해 주세요.',
  loose: '날짜인지 확실하지 않은 숫자예요.',
  examRange: '시험 기간의 첫날로 채웠어요. 실제 시험 날짜를 확인해 주세요.',
  week: '한 주의 기간이나 시작일일 수 있어요. 정확한 날짜를 확인해 주세요.',
  midnight: '자정은 전날 밤인지 그날 밤인지 헷갈릴 수 있어요. 시각을 직접 정해 주세요.',
  ampm: '오전인지 오후인지 확인해 주세요.',
  badTime: '시각을 정확히 읽지 못했어요.',
  approx: '시각이 대략적이거나 앞뒤가 불분명해요.',
  manyTimes: '시각이 여러 개라 하나를 골랐어요.',
  timeRange: '제출 시간의 끝을 마감으로 채웠어요.',
  sharedTime: '다른 줄에 적힌 시각이 이 일정의 시각인지 확인해 주세요.',
  arrival: '입실이나 종료 시각일 수 있어요.',
  bothKinds: '시험과 과제 단서가 함께 있어요. 종류를 확인해 주세요.',
  noKind: '시험인지 과제인지 알 수 있는 말이 분명하지 않아요.',
  notEvent: '시험이나 마감 날짜가 아닐 수 있어요.',
  start: '시작하는 날짜일 수 있어요.',
  relation: '이 날짜의 앞이나 뒤를 뜻할 수 있어요.',
  changed: '일정이 바뀌었다는 말이 있어요. 최신 일정인지 확인해 주세요.',
  cancelled: '취소되거나 없다는 말이 있어요.',
  unsure: '글쓴이도 확실하지 않거나 아직 정해지지 않은 일정이에요.',
  borrowed: '이름을 다른 날짜가 적힌 줄에서 가져왔어요. 제목을 확인해 주세요.',
  mixed: '날짜가 여러 개라 서로 섞였을 수 있어요.',
  leftover: '읽지 못한 숫자나 시각 표현이 있어요.',
  today: '공지를 쓴 날짜일 수 있어요.',
  conflict: '같은 이름의 일정이 다른 날짜나 시각으로도 적혀 있어요.',
} as const;

// ── 토큰 ──────────────────────────────────────────────────────────────

export interface TimeToken {
  start: number;
  end: number;
  value: string | null;
  issues: string[];
  /** 12시간제인지 알 수 없는 시(1~12). 오전·오후가 없을 때만 있다. */
  bareHour: number | null;
  meridiem: string;
  to?: TimeToken;
}

export interface DateToken {
  start: number;
  end: number;
  /** weak: 요일만 있거나 날짜로 확정할 수 없는 말. 단서가 있고 다른 날짜가 없을 때만 쓴다. */
  weak: boolean;
  today: boolean;
  year: number | null;
  month: number;
  day: number;
  date: string | null;
  issues: string[];
  weekdays: number[];
  to?: DateToken;
}

export interface Unit {
  text: string;
  /** 토큰 자리를 지운 글. text와 길이가 같다. */
  rest: string;
  /** 줄 안에서의 시작 위치 */
  at: number;
  line: number;
  block: number;
  /** 같은 문장에서 나온 단위끼리 같은 번호 */
  sentence: number;
  dates: DateToken[];
  /** 다른 일의 날짜라 dates에서 빠졌더라도, 제 날짜가 적혀 있었는가 */
  dated: boolean;
  times: TimeToken[];
  cues: Cue[];
  dropped: boolean;
}

export interface Cue {
  kind: Kind;
  word: string;
  at: number;
  /** 마감, 제출처럼 종류를 정하는 힘이 약한 말 */
  generic: boolean;
}

export const HOLE = '\u0001';
export const DAYS = '일월화수목금토';
export const pad = (n: number): string => String(n).padStart(2, '0');
export const hhmm = (h: number, m: number): string => `${pad(h)}:${pad(m)}`;
export const blank = (s: string): string => ' '.repeat(s.length);

/** 겹치지 않고 위치 순인 자리들을 한 번에 지운다. */
export function punch(text: string, spans: readonly { start: number; end: number }[]): string {
  let out = '';
  let last = 0;
  for (const { start, end } of spans) {
    out += text.slice(last, start) + HOLE.repeat(end - start);
    last = end;
  }
  return out + text.slice(last);
}

/** 위치 순 목록에서 at 이후의 첫 번째 자리 */
export function lowerBound(list: readonly { start: number }[], at: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.start < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 위치 순 목록에서 [from, to) 안에서 시작하는 것 */
export const within = <T extends { start: number }>(list: readonly T[], from: number, to: number): T[] =>
  list.slice(lowerBound(list, from), lowerBound(list, to));

/** re가 찾은 자리를 차례로 넘기고, fn이 true를 돌려주면 그 자리를 지운다. */
export function take(text: string, re: RegExp, fn: (m: RegExpMatchArray & { index: number }) => boolean): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (!fn(m as RegExpMatchArray & { index: number })) continue;
    out += text.slice(last, m.index) + HOLE.repeat(m[0].length);
    last = m.index! + m[0].length;
  }
  return out + text.slice(last);
}
