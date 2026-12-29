import { addDays, daysBetween, weekStart, weekday } from '../kst';
import { type DateToken, DAYS, lowerBound, MSG, pad, punch, take, type TimeToken } from './types';
import { readTime } from './times';

// ── 날짜 ──────────────────────────────────────────────────────────────

const validDate = (y: number, m: number, d: number): boolean =>
  m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`;

const EN_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// 날짜 바로 뒤의 요일: (화), 화요일, 화욜, " 화 ", (Tue), (화, …
const RE_AFTER_DAY =
  /^\s{0,3}(?:[(\[]\s?([일월화수목금토])(?:요일|욜)?(?=[\s,)\]/·\u0001])[)\]]?|,?\s?([일월화수목금토])(?:요일|욜)|\s?([월화수목금토])(?=[\s,)\d\u0001]|$)|\s([일])(?=[\s,)\u0001]|$)|[(]?\s?(sun|mon|tue|wed|thu|fri|sat)[a-z]{0,6}\.?[)]?)/i;

// 분수나 점수로 읽어야 하는 앞뒤 말
const RATIO_AFTER = /^\s?(?:점|만점|%|배|학점|지점)/;
const RATIO_AFTER_SMALL = /^\s?(?:정도|이상|이하|미만|이내|가량|분량|수준|쪽|페이지|명|개|문제|문항|장|만큼|[을를이가은는의]?\s?(?:진행|완료|출석|차지|넘))/;
const RATIO_BEFORE = /(?:점수|득점|평균|총점|만점|전체|진도|상위|평점|[율률])\s?[은는이가의:]?\s?$/;
// "점수는 3/12(금)까지"처럼 요일이나 "까지"가 붙으면 점수 비율이 아니라 마감일이다.
const SCORE_BEFORE = /점수\s?[은는이가의:]?\s?$/;
const DUE_AFTER = /^[\s\u0001]*까지/;
const NOT_DATE_AFTER = /^\s?(?:점|%|장|절|버전|학점|배|GB|MB|cm|kg|번|쪽|페이지|주차|교시|호|분반|단원|강|문제|개|명)/i;
const NOT_DATE_BEFORE = /(?:v|ver\.?|버전|평점|학점|ch\.?|chapter|p\.?|pp\.?|문제|연습문제|절|섹션|예제|그림|표)\s?$/i;

export function newDate(start: number, end: number, year: number | null, month: number, day: number): DateToken {
  return { start, end, weak: false, today: false, year, month, day, date: null, issues: [], weekdays: [] };
}

export interface Clock {
  today: string;
  /** 글에 "2025학년도"처럼 학년도가 적혀 있으면 그 해 */
  schoolYear: number | null;
}

/** 연도가 없는 날짜를 오늘 이후 가장 가까운 날로 정한다. */
function resolve(d: DateToken, clock: Clock): void {
  if (d.date !== null) return;
  const { today } = clock;
  const thisYear = Number(today.slice(0, 4));
  if (d.year !== null) {
    if (!validDate(d.year, d.month, d.day)) {
      d.issues.push(MSG.invalid);
      return;
    }
    d.date = iso(d.year, d.month, d.day);
  } else {
    let y = thisYear;
    const md = `${pad(d.month)}-${pad(d.day)}`;
    if (md < today.slice(5)) y += 1;
    if (clock.schoolYear !== null) {
      const written = clock.schoolYear + (d.month <= 2 ? 1 : 0);
      if (written !== y && clock.schoolYear !== y) {
        d.issues.push(MSG.otherYear);
        y = written;
      }
    }
    if (!validDate(y, d.month, d.day)) {
      d.issues.push(MSG.invalid);
      return;
    }
    d.date = iso(y, d.month, d.day);
    if (y > thisYear && daysBetween(today, d.date) > 60) d.issues.push(MSG.nextYear);
  }
  if (d.date < today) d.issues.push(MSG.past);
  if (daysBetween(today, d.date) > 180) d.issues.push(MSG.far);
}

function nearestDay(day: number, today: string): string | null {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  for (let i = 0; i < 3; i++) {
    if (validDate(y, m, day) && iso(y, m, day) >= today) return iso(y, m, day);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return null;
}

const RE_RELWEEK = /(?<![가-힣])(이번|요번|금|다음|담|차|다다음|돌아오는)\s?주(?!차|간|말)\s?(?:중\s)?([일월화수목금토])(?:요일|욜|(?=[\s,까에\u0001]|$))/g;
const RE_VAGUE =
  /(?<!\d)\d{1,2}월\s?(?:초|말|중순|하순|중(?!간)|(?:첫|둘|셋|넷|다섯|마지막)\S?\s?째?\s?주|\d\s?주차?)|(?<![가-힣])(?:이번|요번|다음|담|다다음)\s?(?:주말|주(?!차|간)|수업|시간)|(?<![가-힣])주말/g;

/** 학번, 전화번호, 호실처럼 날짜가 아닌 네 자리 숫자의 앞뒤 말 */
const CODE_BEFORE = /(?:학번|번호|코드|전화|내선|연락처|문의|비밀번호|비번|암호|계좌|ID|PW|tel|강의실|고사장|시험장|교실|좌석|[가-힣](?:관|동|홀|센터)|시간|시각|0\d{1,2}|\d{3,})\s?[은는:.-]?\s?$/i;
const CODE_AFTER = /^\s?(?:호|실|강의실|번(?!까지)|원|명|점|분반|자|단어|쪽|페이지|학번|[-.\d:/])/;

interface Packed {
  dates: DateToken[];
  times: TimeToken[];
  rest: string;
  /** 날짜와 시각처럼 보이지만 읽지 못한 자리 */
  unread: { start: number; end: number }[];
}

const LABEL_BEFORE = /(?:마감일?|기한|기간|일시|날짜|일자|제출일|시험일)\s?[은는:]?\s?$/;
const ID_BEFORE = /(?:분반|과목|학수|수강생|회원|사번|접수|학생|이름|성명)\s?[은는:]?\s?$/;
const DUE_BEFORE = /(?:과제|숙제|레포트|리포트|보고서|시험|고사|퀴즈|제출|마감|기한|기간|일시|날짜|일자|까지)[^\n]{0,8}$/;
const RE_SIX = /(?<![\dA-Za-z]|\d[-.:/])(\d{2})(\d{2})(\d{2})(\s?\(([일월화수목금토])(?:요일)?\))?(?:\s?[~-]\s?(\d{2})(\d{2})(\d{2})(\s?\(([일월화수목금토])(?:요일)?\))?)?(?![\dA-Za-z]|[-.:/]\d)(?:([\s,]{1,3})(\d{2})(\d{2})(?!\d|\s?(?:호|번|명|원|점|자|쪽)))?/g;

/**
 * "270426 23:59"처럼 붙여 쓴 연월일. 학번, 호실, 과목 코드일 수 있어서 오늘 둘레의 있는 날짜이고,
 * 뒤에 시각·요일·"까지"가 있거나 앞에 "마감", "일시" 같은 이름표가 있을 때만 읽는다. 늘 확인 필요로 둔다.
 */
function findSix(text: string, today: string, out: Packed): string {
  const token = (start: number, end: number, y: string, mo: string, d: string, day: string | undefined): DateToken | null => {
    const [year, month, date] = [2000 + Number(y), Number(mo), Number(d)];
    if (!validDate(year, month, date)) return null;
    const away = daysBetween(today, iso(year, month, date));
    if (away < -60 || away > 240) return null;
    const t = newDate(start, end, year, month, date);
    t.issues.push(MSG.loose);
    if (day) t.weekdays.push(DAYS.indexOf(day));
    return t;
  };
  return take(text, RE_SIX, (m) => {
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    const after = text.slice(end, end + 8);
    if (CODE_BEFORE.test(before) || ID_BEFORE.test(before) || CODE_AFTER.test(after)) return false;
    const firstEnd = m.index + 6 + (m[4]?.length ?? 0);
    const dayEnd = m[11] === undefined ? end : end - 4 - m[11].length;
    const from = token(m.index, firstEnd, m[1]!, m[2]!, m[3]!, m[5]);
    const to = m[6] === undefined ? null : token(dayEnd - 6 - (m[9]?.length ?? 0), dayEnd, m[6], m[7]!, m[8]!, m[10]);
    const clock = m[12] !== undefined && Number(m[12]) <= 24 && Number(m[13]) <= 59;
    const timed = clock || /^[\s,]{0,3}\u0001/.test(after);
    const due = /^\s?까지/.test(after);
    const cue = DUE_BEFORE.test(before);
    if (!LABEL_BEFORE.test(before) && !due && !(m[5] ?? m[10]) && !(timed && cue)) {
      // 날짜일 수도 있는 숫자는 읽지 않고 넣지 않은 줄로만 알린다.
      if (from && cue) out.unread.push({ start: m.index, end });
      return false;
    }
    if (!from || (m[6] !== undefined && !to) || (m[11] !== undefined && !clock)) {
      out.unread.push({ start: m.index, end });
      return false;
    }
    if (to) from.to = to;
    out.dates.push(from);
    if (clock) out.times.push(readTime(end - 4, end, '', Number(m[12]), Number(m[13]), m[12]!));
    return true;
  });
}

/** "0423 2359"처럼 붙여 쓴 월일과 시각. 시험·과제 단서가 있는 글에서만 읽고 늘 확인 필요로 둔다. */
export function findPacked(source: string, hasCue: boolean, today: string): Packed {
  const out: Packed = { dates: [], times: [], rest: source, unread: [] };
  if (!hasCue || !/\d{4}/.test(source)) return out;
  const text = findSix(source, today, out);
  const others = /\d\s?[./월-]\s?\d/.test(text);
  out.rest = take(text, /(?<!\d)(\d{2})(\d{2})(?!\d)(?:(\s?\(([일월화수목금토])(?:요일)?\)|\s?([일월화수목금토])요일)?([\s,]{1,3})(\d{2})(\d{2})(?!\d))?/g, (m) => {
    const end = m.index + m[0].length;
    if (CODE_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) return false;
    if (CODE_AFTER.test(text.slice(end, end + 6))) return false;
    const [mo, d] = [Number(m[1]), Number(m[2])];
    const [h, min] = [Number(m[7]), Number(m[8])];
    const pair = m[7] !== undefined;
    const month = mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
    const clock = pair && h <= 24 && min <= 59;
    // 혼자 있는 숫자는 0으로 시작하고 다른 날짜가 없을 때만 날짜로 본다. "1030"은 시각일 수 있다.
    if (!month || (pair ? !clock : others || mo > 9)) {
      if (pair && !others && mo < 20 && out.unread.length === 0) out.unread.push({ start: m.index, end });
      return false;
    }
    const dayEnd = m.index + 4 + (m[3]?.length ?? 0);
    const t = newDate(m.index, dayEnd, null, mo, d);
    t.issues.push(MSG.loose);
    const day = m[4] ?? m[5];
    if (day) t.weekdays.push(DAYS.indexOf(day));
    out.dates.push(t);
    if (pair) out.times.push(readTime(end - 4, end, '', h, min, m[7]!));
    return true;
  });
  return out;
}

export function findDates(withoutTimes: string, today: string, packed: DateToken[] = []): { tokens: DateToken[]; rest: string } {
  const tokens: DateToken[] = [...packed];
  let rest = withoutTimes;
  const add = (m: { index: number; 0: string }, y: number | null, mo: number, d: number): DateToken => {
    const t = newDate(m.index, m.index + m[0].length, y, mo, d);
    tokens.push(t);
    return t;
  };
  const near = (i: number): string => rest.slice(Math.max(0, i - 12), i);

  rest = take(
    rest,
    /(?<!\d|\d[./-])(?:(20\d{2})\s?(?:년|[.\-/])|['’](\d{2})\s?(?:년|[.\-/])|(\d{2})(?:년|(?=[.\-/]\s?\d{1,2}[.\-/]\s?\d)[.\-/]))\s{0,2}(\d{1,2})\s?(?:월|[.\-/])\s{0,2}(\d{1,2})(?!\d)(?:\s?일|\.(?!\d))?/g,
    (m) => {
      const short = m[2] ?? m[3];
      const y = m[1] !== undefined ? Number(m[1]) : 2000 + Number(short);
      if (m[1] === undefined && Math.abs(y - Number(today.slice(0, 4))) > 1) {
        const t = add(m, null, 0, 0);
        t.weak = true;
        t.issues.push(MSG.noDate);
        return true;
      }
      const t = add(m, y, Number(m[4]), Number(m[5]));
      if (m[1] === undefined) t.issues.push(MSG.loose);
      return true;
    },
  );
  rest = take(rest, /(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g, (m) => {
    if (!validDate(Number(m[1]), Number(m[2]), Number(m[3])) || /학번\s?:?\s?$/.test(near(m.index))) return false;
    add(m, Number(m[1]), Number(m[2]), Number(m[3])).issues.push(MSG.loose);
    return true;
  });
  rest = take(rest, /(?<!\d|\d\s?\/\s?)(\d{1,2})\s?월\s{0,2}(\d{1,2})(?!\d)(?:\s?일(?!간|정도|이내)|(?=\s?[~,(\-]|\s|[가-힣]|$))/g, (m) => {
    add(m, null, Number(m[1]), Number(m[2]));
    return true;
  });
  rest = take(rest, /(?<![\d/])(\d{1,2})(\s?)\/\s?(\d{1,2})(?![\d/]|[.:]\d)(?:일(?![가-힣]*요일))?/g, (m) => {
    const mo = Number(m[1]);
    const d = Number(m[3]);
    const after = rest.slice(m.index + m[0].length, m.index + m[0].length + 14);
    const hasDay = RE_AFTER_DAY.test(after);
    const before = near(m.index);
    const due = SCORE_BEFORE.test(before) && (hasDay || DUE_AFTER.test(after));
    if (RATIO_AFTER.test(after) || (RATIO_BEFORE.test(before) && !due)) return false;
    if (mo > 12 && mo <= 31 && d >= 1 && d <= 12) {
      // "20/10"처럼 일/월 순서로 보이면 버리지 않고 직접 고르게 한다.
      const t = add(m, null, 0, 0);
      t.weak = true;
      t.issues.push(MSG.noDate);
      return true;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    if (!hasDay && RATIO_AFTER_SMALL.test(after) && mo <= d && d <= 10) return false;
    const t = add(m, null, mo, d);
    if (!hasDay && RATIO_AFTER_SMALL.test(after)) t.issues.push(MSG.loose);
    // "과제 1/2", "퀴즈 3/3"은 날짜보다 분수나 횟수일 수 있다.
    else if (!hasDay && (/\s/.test(m[0]) || ((mo === d || (d <= 4 && mo < d)) && !/^\s?(?:까지|에|\u0001)/.test(after)))) t.issues.push(MSG.loose);
    return true;
  });
  rest = take(rest, /(?<!\d|\d[./:~-])(\d{1,2})([.-])(\s?)(\d{1,2})(?![\d:/]|[.-]\d)(\.)?/g, (m) => {
    const mo = Number(m[1]);
    const d = Number(m[4]);
    const after = rest.slice(m.index + m[0].length, m.index + m[0].length + 14);
    const hasDay = RE_AFTER_DAY.test(after);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    if (NOT_DATE_AFTER.test(after) || NOT_DATE_BEFORE.test(near(m.index))) return false;
    if (!hasDay && (m[2] === '-' || m[3] !== '') && d < 10) return false;
    if (!hasDay && m[4]!.length < 2 && !/^\s?(?:까지|에)/.test(after)) return false;
    const t = add(m, null, mo, d);
    if (!hasDay) {
      t.issues.push(MSG.loose);
      t.weak = m[2] === '-' || m[3] !== '';
    }
    return true;
  });
  rest = take(rest, /(?<![a-z])(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\.?\s?(\d{1,2})(?:st|nd|rd|th)?(?![\d:])(?:,\s?(20\d{2}))?/gi, (m) => {
    const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[1]!.toLowerCase()) + 1;
    add(m, m[3] ? Number(m[3]) : null, mo, Number(m[2])).issues.push(MSG.loose);
    return true;
  });
  rest = take(rest, RE_RELWEEK, (m) => {
    const weeks = m[1] === '다다음' ? 2 : ['다음', '담', '차'].includes(m[1]!) ? 1 : 0;
    const dow = DAYS.indexOf(m[2]!);
    const t = add(m, null, 0, 0);
    t.date = addDays(weekStart(today), weeks * 7 + ((dow + 6) % 7));
    if (m[1] === '돌아오는' && t.date < today) t.date = addDays(t.date, 7);
    t.issues.push(MSG.relative);
    if (t.date < today) t.issues.push(MSG.past);
    t.weekdays.push(dow);
    return true;
  });
  rest = take(rest, /(?<![가-힣])(오늘(?!날)|금일|내일\s?모레|내일|명일|모레|글피|익일)/g, (m) => {
    const t = add(m, null, 0, 0);
    const n = { 오늘: 0, 금일: 0, 내일: 1, 명일: 1, 모레: 2, 글피: 3 }[m[0]] ?? (m[0] === '익일' ? null : 2);
    t.date = n === null ? null : addDays(today, n);
    t.issues.push(MSG.relative);
    t.today = true;
    return true;
  });
  rest = take(rest, RE_VAGUE, (m) => {
    const t = add(m, null, 0, 0);
    t.weak = true;
    t.issues.push(MSG.noDate);
    return true;
  });
  // 연-월-일이나 월-일로 보이지만 읽지 못한 숫자는 버리지 않고 "날짜를 못 읽음"으로 남긴다.
  rest = take(rest, /(?<![\d./-])\d{1,4}[./-]\s?\d{1,2}[./-]\s?\d{1,4}(?![\d./-])/g, (m) => {
    if (NOT_DATE_BEFORE.test(near(m.index))) return false;
    const t = add(m, null, 0, 0);
    t.weak = true;
    t.issues.push(MSG.noDate);
    return true;
  });
  tokens.sort((a, b) => a.start - b.start);

  // 날짜 뒤의 요일을 붙인다.
  const named: { start: number; end: number }[] = [];
  for (const t of tokens) {
    const w = RE_AFTER_DAY.exec(rest.slice(t.end, t.end + 16));
    if (!w) continue;
    const ko = w[1] ?? w[2] ?? w[3] ?? w[4];
    t.weekdays.push(ko ? DAYS.indexOf(ko) : EN_DAYS.indexOf(w[5]!.toLowerCase()));
    const end = t.end + w[0].length;
    named.push({ start: t.end, end });
    t.end = end;
  }
  rest = punch(rest, named);

  // "10/20~24", "10월 20일, 22일"처럼 월이 빠진 날은 앞 날짜의 월을 잇는다.
  const extra: DateToken[] = [];
  const nearby = (t: DateToken | undefined, at: number): t is DateToken => t !== undefined && t.end <= at && at - t.end < 24;
  let passed = 0;
  rest = take(
    rest,
    /(?<![\d/월]|\d[.:])(\d{1,2})(?:\s?일(?!간|정(?!도)|시(?!험)|자|\s?이내|\s?정도|\s?동안|차|\s?전|\s?후|째|\s?연속|\s?이상|\s?안에)|(?<=[,·]\s?\d{1,2})(?=\s{0,3}(?:$|[,)\u0001]|에|까지))|(?<=[~-]\s?\d{1,2})(?!\d|\s?(?:[:/.\d]|시|장|쪽|페이지|단원|챕터|주차|강|점|%|호|층|번|명|분|교시|월|학점)))/g,
    (m) => {
      while (passed < tokens.length && tokens[passed]!.end <= m.index) passed++;
      const prev = [extra.at(-1), tokens[passed - 1]].find((t) => nearby(t, m.index));
      const isDay = /일$/.test(m[0]);
      const gap = prev ? rest.slice(prev.end, m.index) : '';
      const linked = prev !== undefined && prev.month > 0 && !prev.weak && /^[\s\u0001]*(?:부터|에서|[~,\-·&]|과|와|및|,?\s?또는|이?나|\/)[\s\u0001]*$/.test(gap);
      const day = Number(m[1]);
      if (!linked && (!isDay || day < 1)) return false;
      const t = newDate(m.index, m.index + m[0].length, linked ? prev!.year : null, linked ? prev!.month : 0, day);
      if (!linked) {
        t.date = day <= 31 ? nearestDay(day, today) : null;
        t.weak = true;
        t.issues.push(t.date ? MSG.noMonth : MSG.invalid);
      }
      const w = RE_AFTER_DAY.exec(rest.slice(t.end, t.end + 16));
      const ko = w && (w[1] ?? w[2] ?? w[3] ?? w[4]);
      if (ko) t.weekdays.push(DAYS.indexOf(ko));
      extra.push(t);
      return true;
    },
  );
  tokens.push(...extra);
  tokens.sort((a, b) => a.start - b.start);
  const known = [...tokens];
  rest = take(rest, /(?<![가-힣])([일월화수목금토])(?:요일|욜)/g, (m) => {
    // "화요일(10/20)"처럼 바로 뒤에 날짜가 있으면 그 날짜의 요일이다.
    const next = known[lowerBound(known, m.index + m[0].length)];
    const dow = DAYS.indexOf(m[1]!);
    if (next && next.start - m.index - m[0].length < 4 && /^[\s(,]*$/.test(rest.slice(m.index + m[0].length, next.start))) {
      next.weekdays.push(dow);
      return true;
    }
    const t = add(m, null, 0, 0);
    t.weak = true;
    t.date = addDays(today, (dow - weekday(today) + 7) % 7);
    t.weekdays.push(dow);
    t.issues.push(MSG.relative);
    return true;
  });
  tokens.sort((a, b) => a.start - b.start);
  return { tokens, rest };
}

/** "다음 주 화요일(10/20)"처럼 같은 날을 두 번 적은 것과 "10/20~10/24" 같은 기간을 하나로 묶는다. */
export function mergeDates(tokens: DateToken[], times: TimeToken[], line: string, clock: Clock): DateToken[] {
  const out: DateToken[] = [];
  let ti = 0;
  for (const t of tokens) {
    const prev = out.at(-1);
    if (!prev) {
      out.push(t);
      continue;
    }
    let from = prev.end;
    while (ti < times.length && times[ti]!.start < prev.end) ti++;
    // 날짜 바로 뒤의 시각은 건너뛰고 물결표를 찾는다.
    const mid = times[ti];
    if (mid && mid.start < t.start && !mid.to && /^[\s,)]*$/.test(line.slice(prev.end, mid.start))) from = mid.end;
    const gap = t.start - from < 24 && t.start >= from ? line.slice(from, t.start) : 'x';
    if (!prev.to && !t.weak && !prev.today && prev.month > 0 && t.month > 0 && /^[\s)]*(?:까지|부터|에서)?\s*[~-]\s*$|^[\s)]*부터\s*$/.test(gap)) {
      prev.to = t;
      continue;
    }
    const relPrev = prev.month === 0 && prev.date !== null;
    const relNext = t.month === 0 && t.date !== null;
    if (relPrev !== relNext && /^[\s(,:]*$/.test(line.slice(prev.end, t.start)) && t.start - prev.end < 4) {
      const keep = relPrev ? t : prev;
      const other = relPrev ? prev : t;
      if (keep.month > 0) {
        keep.weekdays.push(...other.weekdays);
        if (!other.weak) keep.issues.push(MSG.relative);
        keep.start = Math.min(prev.start, t.start);
        keep.end = Math.max(prev.end, t.end);
        out[out.length - 1] = keep;
        continue;
      }
    }
    out.push(t);
  }
  for (const t of out) {
    if (t.to) {
      const end = t.to;
      if (end.year === null && t.year !== null) end.year = t.year + (end.month < t.month ? 1 : 0);
      resolve(end, clock);
      if (t.year === null && end.date !== null) t.year = Number(end.date.slice(0, 4)) - (t.month > end.month ? 1 : 0);
      const endIssues = [...end.issues];
      if (t.year !== null && validDate(t.year, t.month, t.day)) t.date = iso(t.year, t.month, t.day);
      else t.issues.push(MSG.invalid);
      if (t.date && end.date && t.date > end.date) t.issues.push(MSG.loose);
      t.issues.push(...endIssues);
      checkWeekday(end);
      t.issues.push(...end.issues);
    } else {
      if (t.month > 0) resolve(t, clock);
      else if (t.date === null && t.issues.length === 0) t.issues.push(MSG.noDate);
    }
    checkWeekday(t);
  }
  return out;
}

function checkWeekday(t: DateToken): void {
  if (t.date !== null && t.weekdays.some((w) => w !== weekday(t.date!))) t.issues.push(MSG.dayOfWeek);
}
