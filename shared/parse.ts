// 공지 글에서 시험과 과제 일정을 찾는다. 브라우저 안에서만 돌고 글을 밖으로 보내지 않는다.
//
// 가장 중요한 약속: 틀릴 수 있는 날짜, 시각, 종류를 checks가 빈 채로 내보내지 않는다.
// 그래서 "이상하면 표시"가 아니라, 읽은 근거가 모두 갖춰졌을 때만 checks를 비운다.
//
// 순서: 글자 정리 → 줄마다 날짜·시각 토큰 찾기 → 문장·쉼표 단위로 나누기 → 단위를 묶어 후보 만들기.
// 정규식은 반복 횟수를 모두 묶어 두어 긴 글에서도 걸리는 시간이 글 길이에 비례한다.
import { addDays, daysBetween, weekStart, weekday } from './kst';

type Kind = 'exam' | 'assignment';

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

const MSG = {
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
  mixed: '날짜가 여러 개라 서로 섞였을 수 있어요.',
  leftover: '읽지 못한 숫자나 시각 표현이 있어요.',
  today: '공지를 쓴 날짜일 수 있어요.',
  conflict: '같은 이름의 일정이 다른 날짜나 시각으로도 적혀 있어요.',
} as const;

// ── 토큰 ──────────────────────────────────────────────────────────────

interface TimeToken {
  start: number;
  end: number;
  value: string | null;
  issues: string[];
  /** 12시간제인지 알 수 없는 시(1~12). 오전·오후가 없을 때만 있다. */
  bareHour: number | null;
  meridiem: string;
  to?: TimeToken;
}

interface DateToken {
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

interface Unit {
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
  times: TimeToken[];
  cues: Cue[];
  dropped: boolean;
}

interface Cue {
  kind: Kind;
  word: string;
  at: number;
  /** 마감, 제출처럼 종류를 정하는 힘이 약한 말 */
  generic: boolean;
}

const HOLE = '\u0001';
const DAYS = '일월화수목금토';
const pad = (n: number): string => String(n).padStart(2, '0');
const hhmm = (h: number, m: number): string => `${pad(h)}:${pad(m)}`;
const blank = (s: string): string => ' '.repeat(s.length);

function punch(text: string, start: number, end: number): string {
  return text.slice(0, start) + HOLE.repeat(end - start) + text.slice(end);
}

/** re가 찾은 자리를 차례로 넘기고, fn이 true를 돌려주면 그 자리를 지운다. */
function take(text: string, re: RegExp, fn: (m: RegExpMatchArray & { index: number }) => boolean): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (!fn(m as RegExpMatchArray & { index: number })) continue;
    out += text.slice(last, m.index) + HOLE.repeat(m[0].length);
    last = m.index! + m[0].length;
  }
  return out + text.slice(last);
}

// ── 글자 정리 ─────────────────────────────────────────────────────────

function normalize(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u27a1\u2b95]/g, '→')
    .replace(/[\u2753\u2754\u2049]/g, '?')
    .replace(/\p{Extended_Pictographic}|\ufe0f/gu, ' ')
    .replace(/\r\n?|[\u2028\u2029\u000b\f]/g, '\n')
    .replace(/[\u200b-\u200d\u2060\ufeff\u0001]/g, '')
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[^\S\n\t]/g, ' ')
    .replace(/[\u301c\u223c\u2053\u02dc]/g, '~')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2236\ua789]/g, ':')
    .replace(/[\u2044\u2215]/g, '/')
    .replace(/[【〔［]/g, '[')
    .replace(/[】〕］]/g, ']');
}

const STAMP = String.raw`20\d{2}(?:년 ?|[.\-/] ?)\d{1,2}(?:월 ?|[.\-/] ?)\d{1,2}(?:일|\.)?`;
const CHAT_DAY = new RegExp(`^[\\s-]*${STAMP}\\s*[일월화수목금토]요일[\\s-]*$`);
const CHAT_LINE = new RegExp(`^\\s*\\[?${STAMP},?\\s*(?:오전|오후)?\\s*\\d{1,2}:\\d{2}\\]?,\\s*[^:]{1,30} : `);
const CHAT_PC = /^\s*\[[^\]\n]{1,30}\]\s*\[(?:오전|오후)\s*\d{1,2}:\d{2}\]/;

/** 메신저가 붙인 시각, 주소, 전화번호를 같은 길이의 빈칸으로 바꾼다. */
function mask(line: string): string {
  if (line.length < 80 && CHAT_DAY.test(line)) return blank(line);
  return line
    .replace(CHAT_PC, blank)
    .replace(CHAT_LINE, blank)
    .replace(/(?:https?:\/\/|www\.)[^\s가-힣]{1,2000}/gi, blank)
    .replace(/[\w.+-]{1,64}@[\w.-]{1,100}/g, blank)
    .replace(/(?<!\d)(?:\+82[- ]?)?0?\d{1,3}[-. )]{1,2}\d{3,4}[-. ]\d{4}(?!\d)/g, blank)
    .replace(/(?<!\d)1[568]\d\d-\d{4}(?!\d)/g, blank);
}

// ── 시각 ──────────────────────────────────────────────────────────────

const HALF = '오전|오후|아침|점심|낮|저녁|밤|새벽|[ap]\\.?m\\.?(?![a-z])';
const RE_CLOCK = new RegExp(
  `(?:(?<![가-힣a-z])(${HALF})\\s{0,3})?(?<!\\d|\\d[:.])(\\d{1,2}):(\\d{2})(?::\\d{2})?(?!\\d|:|\\s?/\\s?\\d|월\\s?\\d|[.]\\d|-\\d{1,2}(?![\\d:]))(?:\\s{0,3}([ap])\\.?m\\b\\.?)?`,
  'gi',
);
const RE_HOUR = new RegExp(
  `(?:(?<![가-힣a-z])(${HALF})\\s{0,3})?(?<!\\d|\\d[:./]|월\\s?)(\\d{1,2})(?:\\s?[~-]\\s?(\\d{1,2}))?\\s?시(?!간|험|행|즌|스|청|작|도|리)` +
    '(?:\\s{0,2}(\\d{1,2})\\s?분(?!간)(?:\\s?\\d{1,2}\\s?초)?|\\s{0,2}(반)(?!장|드|별|복|배|영|납|환|대|응)|\\s?정각)?',
  'gi',
);
const RE_AMPM_HOUR = /(?<!\d|\d[:.])(\d{1,2})\s?([ap])\.?m\b\.?/gi;

function readTime(start: number, end: number, half: string, h: number, m: number, raw: string): TimeToken {
  const t: TimeToken = { start, end, value: null, issues: [], bareHour: null, meridiem: '' };
  if (h > 24 || m > 59 || (h === 24 && m > 0)) {
    t.issues.push(MSG.badTime);
    return t;
  }
  let word = half.toLowerCase().replace(/\./g, '');
  if (word === 'am') word = '오전';
  if (word === 'pm') word = '오후';
  t.meridiem = word;
  const late = word === '밤' || word === '저녁' || word === '새벽' || word === '오전';
  if (h === 24 || (h === 0 && m === 0) || (h === 12 && m === 0 && late)) {
    t.issues.push(MSG.midnight);
    return t;
  }
  if (word === '') {
    if (h >= 1 && h <= 12) t.bareHour = h;
    const padded = raw.startsWith('0');
    if (h === 0) t.issues.push(MSG.midnight);
    if (h >= 1 && (h <= 7 || (h === 8 && !padded))) t.issues.push(MSG.ampm);
    if (h >= 1 && h <= 7 && !padded) h += 12;
  } else if (h > 12) {
    if (word === '오전' || word === '아침' || word === '새벽') t.issues.push(MSG.ampm);
  } else if (word === '오후' || word === '저녁') {
    if (h < 12) h += 12;
  } else if (word === '낮' || word === '점심') {
    if (h < 6) h += 12;
    else if (h < 10) t.issues.push(MSG.ampm);
  } else if (word === '밤') {
    if (h >= 6 && h < 12) h += 12;
    else t.issues.push(MSG.midnight);
  } else {
    if (h === 12) h = 0;
    if (h < 6) t.issues.push(MSG.ampm);
  }
  t.value = hhmm(h, m);
  return t;
}

function findTimes(line: string): { tokens: TimeToken[]; rest: string } {
  const tokens: TimeToken[] = [];
  let rest = take(line, RE_CLOCK, (m) => {
    const both = m[1] !== undefined && m[4] !== undefined;
    const t = readTime(m.index, m.index + m[0].length, m[1] ?? (m[4] ? `${m[4]}m` : ''), Number(m[2]), Number(m[3]), m[2]!);
    if (both) t.issues.push(MSG.ampm);
    tokens.push(t);
    return true;
  });
  rest = take(rest, RE_HOUR, (m) => {
    const minutes = m[4] !== undefined ? Number(m[4]) : m[5] !== undefined ? 30 : 0;
    const end = m.index + m[0].length;
    if (m[3] !== undefined) {
      const t = readTime(m.index, end, m[1] ?? '', Number(m[2]), 0, m[2]!);
      t.to = readTime(m.index, end, m[1] ?? '', Number(m[3]), minutes, m[3]);
      if (m[1] !== undefined) t.issues.push(MSG.ampm);
      tokens.push(t);
    } else {
      tokens.push(readTime(m.index, end, m[1] ?? '', Number(m[2]), minutes, m[2]!));
    }
    return true;
  });
  rest = take(rest, RE_AMPM_HOUR, (m) => {
    tokens.push(readTime(m.index, m.index + m[0].length, `${m[2]}m`, Number(m[1]), 0, m[1]!));
    return true;
  });
  rest = take(rest, /자정|정오|(?<![a-z])(?:midnight|noon)(?![a-z])/gi, (m) => {
    const t = readTime(m.index, m.index + m[0].length, m[0] === '정오' || m[0].toLowerCase() === 'noon' ? '낮' : '밤', 12, 0, '12');
    tokens.push(t);
    return true;
  });
  tokens.sort((a, b) => a.start - b.start);

  const merged: TimeToken[] = [];
  for (const t of tokens) {
    const prev = merged.at(-1);
    const gap = prev ? rest.slice(prev.end, t.start) : '';
    if (prev && !prev.to && t.start - prev.end < 12 && /^\s*(?:부터|에서)?\s*[(]?\s*[~-]\s*$|^\s*부터\s*$/.test(gap)) {
      prev.to = t;
      prev.end = t.end;
      rest = punch(rest, prev.start, t.end);
      // "9:00~10:15 PM"의 9시는 오후일 수 있다.
      if (prev.bareHour !== null && (t.meridiem === '오후' || t.meridiem === '밤' || t.meridiem === '저녁')) {
        prev.issues = [MSG.ampm];
        if (prev.value && prev.bareHour < 12) prev.value = hhmm(prev.bareHour + 12, Number(prev.value.slice(3)));
      }
      continue;
    }
    merged.push(t);
  }
  return { tokens: merged, rest };
}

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
const NOT_DATE_AFTER = /^\s?(?:점|%|장|절|버전|학점|배|GB|MB|cm|kg|번|쪽|페이지|주차|교시|호|분반|단원|강|문제|개|명)/i;
const NOT_DATE_BEFORE = /(?:v|ver\.?|버전|평점|학점|ch\.?|chapter|p\.?|pp\.?|문제|연습문제|절|섹션|예제|그림|표)\s?$/i;

function newDate(start: number, end: number, year: number | null, month: number, day: number): DateToken {
  return { start, end, weak: false, today: false, year, month, day, date: null, issues: [], weekdays: [] };
}

interface Clock {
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

function findDates(withoutTimes: string, today: string): { tokens: DateToken[]; rest: string } {
  const tokens: DateToken[] = [];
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
    if (RATIO_AFTER.test(after) || RATIO_BEFORE.test(near(m.index))) return false;
    const hasDay = RE_AFTER_DAY.test(after);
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
  for (const t of tokens) {
    const w = RE_AFTER_DAY.exec(rest.slice(t.end, t.end + 16));
    if (!w) continue;
    const ko = w[1] ?? w[2] ?? w[3] ?? w[4];
    t.weekdays.push(ko ? DAYS.indexOf(ko) : EN_DAYS.indexOf(w[5]!.toLowerCase()));
    const end = t.end + w[0].length;
    rest = punch(rest, t.end, end);
    t.end = end;
  }

  // "10/20~24", "10월 20일, 22일"처럼 월이 빠진 날은 앞 날짜의 월을 잇는다.
  const extra: DateToken[] = [];
  rest = take(
    rest,
    /(?<![\d/월]|\d[.:])(\d{1,2})(?:\s?일(?!간|\s?이내|\s?정도|\s?동안|차|\s?전|\s?후|째|\s?연속|\s?이상|\s?안에)|(?<=[,·]\s?\d{1,2})(?=\s{0,3}(?:$|[,)\u0001]|에|까지))|(?<=[~-]\s?\d{1,2})(?!\d|\s?(?:[:/.\d]|시|장|쪽|페이지|단원|챕터|주차|강|점|%|호|층|번|명|분|교시|월|학점)))/g,
    (m) => {
      const prev = [...tokens, ...extra].filter((t) => t.end <= m.index && m.index - t.end < 24).at(-1);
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
  rest = take(rest, /(?<![가-힣])([일월화수목금토])(?:요일|욜)/g, (m) => {
    // "화요일(10/20)"처럼 바로 뒤에 날짜가 있으면 그 날짜의 요일이다.
    const next = tokens.find((t) => t.start >= m.index + m[0].length && t.start - m.index - m[0].length < 4);
    const dow = DAYS.indexOf(m[1]!);
    if (next && /^[\s(,]*$/.test(rest.slice(m.index + m[0].length, next.start))) {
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
function mergeDates(tokens: DateToken[], times: TimeToken[], line: string, clock: Clock): DateToken[] {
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

// ── 단서 ──────────────────────────────────────────────────────────────

const RE_CUE =
  /(중간고사|기말고사|쪽지\s?시험|시험(?!관|\s?삼아)|퀴즈|(?<!간)고사(?!장|실|하고|본부|성)|(?<![a-z])(?:quiz|midterm|exam)(?!ple))|(과제(?!전형)|숙제|레포트|리포트|보고서|(?<![a-z])(?:assignment|homework|hw(?=\s?#?\d)))|(제출|마감(?!재)|(?<![a-z])(?:due|deadline)(?![a-z]))/gi;

// 단서 바로 뒤에 와도 일정의 뜻이 바뀌지 않는 말. 이 밖의 낱말이 붙으면("시험 감독", "퀴즈 다시보기") 다른 일일 수 있다.
const PLAIN_NEXT =
  /^\s?#?\d{0,2}(?:차|번|회차?)?\s?(?:$|[^가-힣\s]|\s[^가-힣]|(?:은|는|이|가|을|를|도|의|에|로|만|와|과|및|까지|부터|날|일|때)(?=[^가-힣]|$)|(?:이|입|예|이에|이래|래|있|보|봅|봐|봄|본|치|칩|칠|하|합|해|했|됩|된|될|내|냅|시행|실시|진행|응시|시간|시각|시작|일시|일정|일자|날짜|기한|기간|범위|장소|제출|마감|안내|공지|알림|예정|관련|계획|최종|초안|대면|비대면|온라인|오프라인|시험|고사|중간|기말|퀴즈|과제|숙제|레포트|리포트|보고서|시\s|꼭|모두|총|전체|각|오전|오후|다음|이번|방식|방법|유의|주의|준비물|제목|주제|내용|대체|점수|배점|비율|반영|매주|첫|둘|월|화|수|목|금|토|저녁|밤))/;

/** 종류를 정한 단서 뒤에 뜻을 바꿀 수 있는 낱말이 붙었는가 */
function oddNext(text: string, kind: Kind): boolean {
  const cues = findCues(text).filter((c) => c.kind === kind);
  const main = cues.filter((c) => !c.generic);
  // "과제 스택 구현 10/20까지 제출"처럼 마감을 뜻하는 말이 따로 있으면 괜찮다.
  if (main.length < cues.length || (kind === 'assignment' && /까지/.test(text))) return false;
  return main.length > 0 && main.every((c) => {
    const next = text.slice(c.at + c.word.length, c.at + c.word.length + 24);
    return !PLAIN_NEXT.test(next) && !new RegExp(`^\\s?(?:${RE_PLACE.source})`).test(next);
  });
}

function findCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const m of text.matchAll(RE_CUE)) {
    cues.push({ kind: m[1] ? 'exam' : 'assignment', word: m[0], at: m.index, generic: m[3] !== undefined });
  }
  return cues;
}

// 단서 목록에 없지만 종류를 짐작하게 하는 말. 늘 확인 필요와 함께 쓴다.
const WEAK_EXAM = /중간|기말|테스트|셤|평가|응시/;
const WEAK_WORK = /프로젝트|에세이|감상문|독후감|초안|최종본|제안서|소논문|발표\s?자료|업로드|까지/;

const COURTESY =
  /\[[^\]\n]{0,20}(?:공지|안내|알림)[^\]\n]{0,10}\]|공지\s?사항|(?:안내|공지|알려)\s?(?:합니다|드립니다|드려요|드릴게요|해\s?드립니다|말씀)|(?:장소|강의실|고사장|범위)[은는이가:\s]{0,3}(?:추후|미정|나중에|별도)[^.,\n]{0,15}/g;

// 과제를 나눠 준 날, 성적 발표일처럼 시험도 마감도 아닌 날짜에 붙는 말
const NOT_EVENT = new RegExp(
  [
    '(?:(?:중간고사|기말고사|중간|기말|시험|퀴즈|과제|레포트|리포트|보고서|숙제)\\s?\\d{0,2}\\s?)?(?:점수|성적|채점\\s?결과|결과)\\s?(?:발표|공개|확인|입력|열람|공지|조회|정정|이의\\s?신청)(?:일시|일)?',
    '(?:과제|레포트|리포트|보고서|숙제)\\s?\\d{0,2}\\s?(?:공개|배포|배부|출제|오픈)(?:일시|일)?',
    '(?:중간고사|기말고사|시험|퀴즈|고사)\\s?(?:대비|공부|준비)',
  ].join('|'),
  'g',
);
const NOT_EVENT_WORDS = /휴강|보강|개강|종강|공휴일|한글날|추석|설날|축제|수강\s?(?:신청|정정|변경|철회)|등록금|개교\s?기념|작성일|등록일|게시일|공지일|수정일|조회\s?수?\s?:?\s?\d/;

// 날짜 단위에 있으면 시험·마감 날짜가 아닐 수 있는 말
const SUSPICIOUS = new RegExp(
  [
    '성적|결과(?!\\s?(?:보고서|레포트|리포트))|이의\\s?신청|정정|보강|휴강|신청|접수|배부|배포|공개|오픈|채점|피드백|설명회|특강|상담|면담|대신|해설',
    '풀이(?!\\s?(?:과제|제출|를?\\s?제출))|스터디|대비|공부|준비(?!물)|모의|발표(?!\\s?(?:자료|문|대본|ppt))|설문|수강|납부|등록|모집|투표|열람|반환|돌려|다시\\s?보기|정답|복습|감독|근로|이용|가능|완료|양식|서식|다운로드|보신|보셨|치른|치렀|미제출|문의(?!\\s?:)|연락\\s?(?:주|바)|점검|(?:제출|다)\\s?했|열림|열리|기준|주간|지난|저번|작년|출제|업로드\\s?(?:예정|됩|되|했)',
    '(?:시험|고사|퀴즈|과제|제출|마감)\\s?(?:직전|직후|전|후|뒤|이후|이전|끝)(?!\\S*고사)|(?:시험|고사)\\s?기간|에\\s?(?:본|봤|낸|냈|제출한|제출했|치른)|공지|안내|올릴|올립|올라',
  ].join('|'),
  'i',
);
// 날짜 단위에 시험·과제 단서가 없고 제목에서 종류를 가져올 때, 다른 행사일 수 있는 말
const OTHER_EVENT =
  /수업|강의(?!실|동)|세미나|MT|엠티|행사|모임|회의|미팅|행진|총회|체육|대회|공연|소풍|여행|환영|파티|회식|워크숍|워크샵|오리엔테이션|OT(?![a-z])|견학|답사|면접|설명|실습|봉사|동아리|학생회|장학|졸업|축하|생일|약속|방학|개교|공휴일|예비군|투어|박람회|채용|수고|끝났|마쳤|잘\s?보|화이팅|파이팅|발표/;
const CANCELLED = /없|취소|않|면제|생략|미실시|아니|안\s?(?:봄|봐|봅|보고|함|합|해요|내도|봐요)/;
const CANCELLED_DOC = /(?:시험|고사|퀴즈|과제|숙제|레포트|리포트|보고서)(?:은|는|이|가|도)?\s?(?:없|취소|안\s?보|보지\s?않|치르지\s?않|아님|아니|면제|폐지)/;
const UNSURE = /[?]|맞나|아마|것\s?같|거\s?같|같은데|같아|듯(?!이)|일걸|던데|인가|모르겠|확실|예상(?!\s?문제)|잠정|미정|추후|미확정|가안|tbd|tba|이라던|라고\s?들|(?:였|이었)(?:는데|던)|더\s?(?:주신|주셨|준대|드려|드립)/i;
const UNSURE_DOC = /(?:일정|날짜|시간|시각|일시)[^.\n\d]{0,12}(?:미정|추후|별도|따로|잠정|미확정|변동|확정되지|조정\s?중)|잠정\s?일정|가안/;
const CHANGED_DOC =
  /변경|연기(?!자|력)|연장|정정|취소|옮겨|옮긴|옮겼|미뤄|미뤘|미룬|미루|당겨|당겼|앞당|바뀌|바뀐|바뀜|바뀝|바껴|바꿔|바꼈|바뀔|늦추|늦춥|늦춰|늦췄|밀립|밀리|미룹|밀렸|밀려|밀린|대체|(?<!기)말고|아니고|아니라|재공지|오타/;
const CHANGED_LINE = /기존|원래|당초|오류|잘못|수정|조정|→|⇒|➡|->|=>/;
const HARMLESS_CHANGE =
  /수강\s?(?:신청\s?)?(?:및\s?)?(?:변경|정정)|(?:변경|바뀔?|변동)(?:될|\s)?\s?수\s?(?:도\s?)?있|변경\s?(?:시|불가|사항)|연장(?:은|이|도)?\s?(?:없|불가|하지|안|계획)|대체\s?공휴일|성적\s?(?:이의\s?신청|정정)/g;
const APPROX_AFTER = /^\s?(?:이전|이후|전|후|경|쯤|정도|즈음|무렵|이내|안팎|\(?예정\)?\s?\?)/;
const ARRIVAL = /입실|도착|집합|모여|모이|퇴실|종료|끝나|끝납|출발|배부|공개|오픈/;
const SHARED = /모두|둘\s?다|각각|전부|같은|동일|모든/;
const OFFICE = /문의|상담|면담|오피스|office|운영\s?시간|전화|연락|이용\s?시간|평일/i;
const LEFT_TIME =
  /(?:같은|동일한?)\s?(?:시간|시각)|(?:시간|시각)[은는도]?\s?(?:동일|같)|\d\s?교시|(?<![가-힣])(?:오전(?!반)|오후(?!반)|저녁|새벽|밤(?=[\s에까중\u0001]|$)|아침(?=[\s에까\u0001]|$))|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)\s?시(?=[\s에까부반정.,)]|$)/;
const LEFT_NUMBER = /\d\s?[./-]\s?\d|\d\s?:\s?[0-5]\d(?!\d|\s?(?:장|번|쪽|점|문))|\d\s?(?:월(?!\s?\u0001)|시(?!간|험))|\d{1,2}\s?일(?!간|\s?이내|차)/;
/** 날짜로 오해하지 않을 숫자: 학기, 쪽, 문제 번호 */
const NOT_LEFTOVER = /20\d{2}-(?:\d\s?학기|[12](?![\d-]))|\d{1,3}(?:\.\d{1,2}|\/\d{1,3})\s?(?:점|만점|%|배|학점|이상|정도|이하|페이지|쪽|장|절)|(?:pp?\.?|문제|연습문제|교재)\s?\d{1,4}\s?[.~-]\s?\d{1,4}/gi;
const DETAIL_LABEL = /^[\s\-*•·▶■□○●◦※\d.)]{0,8}(?:장소|강의실|고사장|시험장|범위|시험\s?범위|제출|제출\s?(?:처|방법|방식|장소|형식|양식)|준비물|시간|시각|배점|문의|비고|유의|유의\s?사항|주의|참고|대상|형식|분량|감독)\s?:/;
/** "1500", "2359"처럼 쌍점 없이 적은 시각 */
const LEFT_CLOCK = /(?<!\d)(?!20[2-4]\d)(?:[01]\d|2[0-4])[0-5]\d(?!\d|\s?(?:원|명|자|번|호|단어|점|강의실|페이지|쪽))/;
const DATE_LABEL = /(?:일시|날짜|일자|시험일|기한|마감일?|기간|언제)\s?[:은는]?/;

// ── 단위로 나누기 ─────────────────────────────────────────────────────

interface Doc {
  units: Unit[];
  changed: boolean;
}

function split(text: string, from: number, re: RegExp, holes: string): number[] {
  // 토큰 자리는 HOLE이라 구분자로 잡히지 않는다.
  const cuts = [from];
  for (const m of holes.matchAll(re)) cuts.push(from + m.index + m[0].length);
  cuts.push(from + text.length);
  return cuts;
}

const RE_SENTENCE = /(?<=[가-힣a-z)\]\u0001ㅋㅎ~])[.!?。]{1,5}\s{1,5}/gi;
const RE_CHUNK = /[,;|\t]|\s\/{1,2}\s|\s및\s|그리고|(?<=[가-힣]고)\s|·/g;

const OLD_BEFORE = /(?:기존|원래|당초|변경\s?전|이전\s?일정|본래)[^\d\u0001]{0,8}$/;
const OLD_AFTER = /^\s?(?:에서|→|⇒|➡|->|=>|\s?-->)/;
const NEW_AFTER = /^\s?(?:으로|로)(?!\s?(?:제출|업로드))/;
const META_BEFORE = /(?:(?:작성|등록|게시|수정|입력)(?:일시|일자|일|시간|날짜)?|공지일(?:시|자)?)\s?:?\s?$/;
const META_AFTER = /^\s?(?:작성|등록(?!금)|게시)/;

/** keepOld: 바뀌기 전 날짜로 보이는 것도 남긴다. */
function readDoc(source: string, clock: Clock, keepOld: boolean): Doc {
  const units: Unit[] = [];
  let block = 0;
  let sentence = 0;
  const lines = normalize(source).split('\n');
  const masked = lines.map(mask);
  const changed = masked.some((l) => CHANGED_DOC.test(l.replace(HARMLESS_CHANGE, '')));
  lines.forEach((raw, lineNo) => {
    const line = masked[lineNo]!;
    if (line.trim() === '') {
      block++;
      return;
    }
    const t = findTimes(line);
    const d = findDates(t.rest, clock.today);
    let rest = d.rest;
    let times = t.tokens;
    let dates = mergeDates(d.tokens, times, d.rest.replace(/\u0001/g, ' '), clock);

    // 작성일과 바뀌기 전 날짜를 뺀다. 바로 뒤에 붙은 시각도 함께 뺀다.
    const lineChanged = changed || CHANGED_LINE.test(line);
    let ti = 0;
    const span = dates.map((x) => {
      while (ti < times.length && times[ti]!.start < x.end) ti++;
      const next = times[ti];
      const own = next && next.start - x.end < 6 && /^[\s,)]*$/.test(line.slice(x.end, next.start)) ? next : undefined;
      return { x, own, end: own ? Math.max(own.end, x.end) : x.end };
    });
    const hasNew = lineChanged && span.some((s) => NEW_AFTER.test(line.slice(s.end, s.end + 10)));
    const gone = new Set<unknown>();
    const isOld = (s: (typeof span)[number]): boolean => {
      const after = line.slice(s.end, s.end + 10);
      return OLD_AFTER.test(after) || (hasNew && !NEW_AFTER.test(after));
    };
    // "15:00에서 16:00로"처럼 시각만 바뀐 글의 날짜를 버리지 않도록, 줄에 새 날짜가 따로 있을 때만 뺀다.
    const replaced = span.some((s) => !isOld(s));
    for (const s of span) {
      const before = line.slice(Math.max(0, s.x.start - 20), s.x.start);
      const after = line.slice(s.end, s.end + 10);
      const meta = META_BEFORE.test(before) || (META_AFTER.test(after) && s.x.year !== null);
      const old = !keepOld && lineChanged && (OLD_BEFORE.test(before) || (replaced && isOld(s)));
      if (meta || old) {
        gone.add(s.x);
        if (s.own) gone.add(s.own);
      }
    }
    if (gone.size > 0) {
      dates = dates.filter((x) => !gone.has(x));
      times = times.filter((x) => !gone.has(x));
    }

    const make = (a: number, b: number): void => {
      const text = line.slice(a, b);
      if (text.trim() === '') return;
      units.push({
        text: raw.slice(a, b),
        rest: rest.slice(a, b),
        at: a,
        line: lineNo,
        block,
        sentence,
        dates: dates.filter((x) => x.start >= a && x.start < b),
        times: times.filter((x) => x.start >= a && x.start < b),
        cues: findCues(rest.slice(a, b)),
        dropped: false,
      });
    };
    // 토큰은 위치 순이므로 단위마다 전체를 훑지 않도록 날짜가 많은 줄은 앞에서 잘라 쓴다.
    const sentences = split(line, 0, RE_SENTENCE, rest);
    for (let i = 0; i + 1 < sentences.length; i++) {
      const [a, b] = [sentences[i]!, sentences[i + 1]!];
      sentence++;
      const count = dates.reduce((n, x) => n + (x.start >= a && x.start < b ? 1 : 0), 0);
      if (count < 2) {
        make(a, b);
        continue;
      }
      const chunks = split(line.slice(a, b), a, RE_CHUNK, rest.slice(a, b));
      for (let j = 0; j + 1 < chunks.length; j++) make(chunks[j]!, chunks[j + 1]!);
    }
  });
  return { units, changed };
}

// ── 장소, 범위, 제출 방법, 제목 ───────────────────────────────────────

const RE_LABELED = {
  place: /(?:장소|강의실|고사장|시험장)\s?[:은는]\s?([^\n\t|]{1,60})/,
  scope: /범위\s?[:은는]\s?([^\n\t|]{1,120})/,
  submit: /제출\s?(?:처|방법|방식|장소)?\s?:\s?([^\n\t|]{1,60})/,
};
const RE_PLACE =
  /(?:(?<![가-힣])[가-힣]{1,12}(?:관|동|홀|센터)\s?)(?:지하\s?)?[A-Z]?(?:\d{1,2}-\d{3}|\d{3,5}|\d{1,2}(?=\s?호))(?:-\d{1,4})?(?:\s?호)?(?:실|강의실)?|(?<![\d가-힣])[A-Z]?\d{3,5}호(?:실)?|강의실\s?[A-Z]?\d{2,5}호?/;
const RE_SCOPE =
  /(?:(?:ch|chapter)\.?\s?\d{1,2}\s?[~-]\s?\d{1,2}|제?\d{1,3}\s?(?:장|단원|과|강|주차|쪽|페이지)?\s?(?:~|-|부터)\s?제?\d{1,3}\s?(?:장|단원|과|강|주차|쪽|페이지)(?:까지)?)/i;
const RE_SUBMIT = /((?:LMS|이메일|메일|e-?mail|구글\s?폼|스마트\s?캠퍼스|e-?class|클래스룸|깃허브|github|과제함|출력물|인쇄물|종이)(?:\s?과제함)?)/i;

const tidy = (s: string): string =>
  s
    .replace(/[\u0001\s]+/g, ' ')
    .replace(/^[\s,.:;/|\-]+|[\s,.:;/|\-(]+$/g, '')
    .replace(/(?:입니다|이에요|예요)$/, '')
    .replace(/(?:에서|으로|로)?\s?(?:진행|실시|시행)(?:합니다|됩니다|해요)?$/, '')
    .trim();

function details(units: Unit[], kind: Kind): Pick<Candidate, 'place' | 'scope' | 'submitMethod'> {
  let place = '';
  let scope = '';
  let submitMethod = '';
  for (const u of units) {
    // 한 줄에 여러 항목을 적은 글은 " / "나 쉼표 뒤 다른 항목 이름에서 끊는다.
    const cut = (s: string): string => tidy(s.split(/\s\/\s|[,;.]\s?(?=(?:장소|범위|시간|일시|제출|준비물)\s?[:은는])/)[0]!);
    place ||= cut((RE_LABELED.place.exec(u.rest)?.[1] ?? '').replace(/^.*\u0001[\s,/]*/, '')).replace(/^(?:미정|추후|별도).*$/, '');
    scope ||= cut(RE_LABELED.scope.exec(u.text)?.[1] ?? '');
    if (kind === 'assignment') {
      const value = RE_LABELED.submit.exec(u.rest)?.[1] ?? '';
      if (!value.includes(HOLE)) submitMethod ||= cut(value);
    }
  }
  for (const u of units) {
    if (u.dropped || OFFICE.test(u.text)) continue;
    place ||= RE_PLACE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'exam') scope ||= RE_SCOPE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'assignment') submitMethod ||= RE_SUBMIT.exec(u.text)?.[1] ?? '';
  }
  return { place, scope: scope.replace(/(까지)까지$/, '$1'), submitMethod };
}

const TITLE_NOISE =
  /\[[^\]\n]{0,30}\]|\([^)\n]{0,60}\)|(?:일시|날짜|일자|시험일|기한|기간|시간|장소|안내|공지|일정표?|계획|시간표)(?=[\s:]|$)|^[\s\-*•·▶■□○●◦※✔☆★◆◇#]{1,8}|^\s?\d{1,2}[.)]\s/g;

/** 단서까지의 앞말 세 낱말과 뒤따르는 번호를 제목으로 쓴다. */
function phrase(u: Unit, kind: Kind, d: DateToken): string {
  const cues = u.cues.filter((c) => c.kind === kind).sort((a, b) => distance(a, u, d) - distance(b, u, d));
  const cue = cues.find((c) => !c.generic) ?? cues[0];
  if (!cue) return '';
  const head = u.rest
    .slice(Math.max(0, cue.at - 40), cue.at)
    .split(/[\u0001,;:|\t()\[\]!?.]/)
    .at(-1)!
    .replace(TITLE_NOISE, ' ')
    .replace(RE_SCOPE, ' ')
    .split(/\s+/)
    .filter((w) => w && !/까지$|^(?:때문에|오전|오후|저녁|아침|밤|새벽|아|야|까지|에|은|는|이|가|을|를|의|및|이번|본|우리|얘들아|안녕하세요|대신|위|아래|\d{1,2}[.)]?|[-*•·▶■□○●◦※~]+)$/.test(w))
    .slice(-3);
  const tail = /^\s?#?\d{1,2}(?!\d|\.\d|\s?[%점/월일시~장주])(?:차)?/.exec(u.rest.slice(cue.at + cue.word.length))?.[0] ?? '';
  const after = u.rest.slice(cue.at + cue.word.length + tail.length);
  const course = /^\s?\(([가-힣a-z][가-힣a-z ]{1,14}\d?)\)/i.exec(after)?.[1] ?? '';
  return tidy([course, ...head, cue.word.replace(/\s/g, '') + tail].join(' ')).slice(0, 60);
}

/** 목록 줄에서 과목 이름으로 보이는 앞부분 */
function rowName(u: Unit): string {
  const s = u.rest.slice(0, 200).replace(TITLE_NOISE, ' ').split(/[\u0001:|\t(,/]/).map((x) => x.replace(TITLE_NOISE, ' ').trim());
  const name = s.find((x) => /[가-힣a-z]{2}/i.test(x) && !/^(?:까지|에서|입니다|에\s)/.test(x)) ?? '';
  return name.length <= 20 && !/다$|요$|수업|시작|\d\s?분|(?:전|후)(?:까지|에)?(?:\s|$)/.test(name) ? tidy(name) : '';
}

// ── 후보 만들기 ───────────────────────────────────────────────────────

const kindsOf = (cues: Cue[]): Set<Kind> => new Set(cues.map((c) => c.kind));
function distance(c: Cue, u: Unit, d: DateToken): number {
  const at = u.at + c.at;
  return at >= d.end ? at - d.end : d.start - at;
}

/** 가장 가까운 단서를 고른다. 날짜가 하나면 분명한 단서(시험, 과제)를 마감·제출보다 먼저 본다. */
function nearestKind(units: Unit[], d: DateToken, crowded = false): Kind | null {
  let best: Kind | null = null;
  let score = Infinity;
  for (const u of units) {
    for (const c of u.cues) {
      const s = distance(c, u, d) + (c.generic && !crowded ? 100_000 : 0);
      if (s < score) {
        score = s;
        best = c.kind;
      }
    }
  }
  return best;
}

const FILLER =
  /[\u0001\s\d.,:;~()\[\]\/|\-*•·▶■□○●◦※✔#!]|까지|부터|에서|에|입니다|이에요|예요|시작|진행|실시|합니다|됩니다|일시|날짜|일자|시험일|기한|기간|시간|장소|강의실|월|일|호/g;

interface Item extends Candidate {
  unit: Unit;
  generic: boolean;
  /** "과제 3"처럼 하나뿐인 일정의 제목 줄에서 종류를 가져왔을 때 그 줄 */
  parent: Unit | null;
}

export function parseNotice(text: string, today: string): Candidate[] {
  const years = new Set<number>();
  let schoolYear: number | null = null;
  for (const m of text.matchAll(/(?<!\d)(20\d{2})\s?(학년도|년\s?\d\s?학기|-\d\s?학기|년)?/g)) {
    if (!m[2]) continue;
    years.add(Number(m[1]));
    if (m[2] !== '년' && schoolYear === null) schoolYear = Number(m[1]);
  }

  const clock = { today, schoolYear };
  let { units, changed } = readDoc(text, clock, false);
  // 바뀌기 전 날짜를 빼고 나니 남는 날짜가 없으면, 일정을 잃지 않도록 다시 넣고 확인을 받는다.
  if (!units.some((u) => u.dates.some((d) => !d.weak))) {
    const again = readDoc(text, clock, true);
    if (again.units.some((u) => u.dates.some((d) => !d.weak))) {
      units = again.units;
      changed = true;
    }
  }
  if (!units.some((u) => u.dates.length > 0)) return [];

  // 1. 시험도 마감도 아닌 날짜를 뺀다.
  const docCues = units.some((u) => u.cues.length > 0);
  for (const u of units) {
    if (u.dates.length === 0) continue;
    const without = u.rest.replace(NOT_EVENT, ' ');
    const cues = findCues(without);
    if (cues.length === 0 && (without !== u.rest || NOT_EVENT_WORDS.test(u.rest))) u.dropped = true;
  }
  const strong = units.reduce((n, u) => n + (u.dropped ? 0 : u.dates.filter((d) => !d.weak && !d.today).length), 0);
  const spareDays = new Map<number, number[]>();
  for (const u of units) {
    if (u.dropped || u.dates.length === 0) continue;
    const all = u.dates;
    const firm = u.dates.some((d) => !d.weak);
    u.dates = u.dates.filter((d) => {
      const rest = u.text.slice(d.end - u.at, d.end - u.at + 8);
      if (/^\s?(?:말고|아니)/.test(rest) && strong > 1) return false;
      if (d.weak) return !firm && (u.cues.length > 0 || (strong === 0 && docCues));
      if (d.today) return u.cues.length > 0 || (strong === 0 && docCues);
      return true;
    });
    // 쓰지 않은 요일이 남으면 날짜와 맞는지 나중에 견준다.
    const spare = all.filter((d) => !u.dates.includes(d)).flatMap((d) => d.weekdays);
    if (spare.length > 0) spareDays.set(u.sentence, [...(spareDays.get(u.sentence) ?? []).slice(-20), ...spare]);
  }

  // 2. 묶음(빈 줄로 나뉜 덩어리)과 문장마다 날짜 수를 센다.
  const active = units.filter((u) => !u.dropped);
  const total = active.reduce((n, u) => n + u.dates.length, 0);
  if (total === 0) return [];
  const single = total === 1;
  const byLine = new Map<number, Unit[]>();
  for (const u of units) {
    const same = byLine.get(u.line);
    if (!same) byLine.set(u.line, [u]);
    else if (same.length < 50) same.push(u);
  }
  const byBlock = new Map<number, Unit[]>();
  const bySentence = new Map<number, Unit[]>();
  for (const u of active) {
    byBlock.set(u.block, [...(byBlock.get(u.block) ?? []).slice(-400), u]);
    bySentence.set(u.sentence, [...(bySentence.get(u.sentence) ?? []).slice(-400), u]);
  }
  const countDates = (us: Unit[]): number => us.reduce((n, u) => n + u.dates.length, 0);
  const blockDates = new Map([...byBlock].map(([k, us]) => [k, countDates(us)]));

  // 3. 글 전체에 걸리는 말
  const docChecks: string[] = [];
  if (changed) docChecks.push(MSG.changed);
  const plain = units.map((u) => u.rest);
  if (plain.some((r) => CANCELLED_DOC.test(r))) docChecks.push(MSG.cancelled);
  if (plain.some((r) => UNSURE_DOC.test(r.replace(COURTESY, ' ')))) docChecks.push(MSG.unsure);

  // 날짜 없는 줄의 시각이 어느 일정 것인지 모르면 모든 일정에 표시한다.
  const strayTimes = active.filter(
    (u) => u.dates.length === 0 && !OFFICE.test(u.text) && (u.times.length > 0 || LEFT_TIME.test(u.rest)),
  );
  const docStray = single ? [] : strayTimes.filter((u) => blockDates.get(u.block) === 0);
  const blockStray = new Map<number, Unit[]>();
  if (!single) {
    for (const u of strayTimes) {
      if (blockDates.get(u.block) !== 0) blockStray.set(u.block, [...(blockStray.get(u.block) ?? []).slice(-20), u]);
    }
  }
  // "날짜 / 제목 / 날짜 / 제목"인지 "제목 / 날짜 / 제목 / 날짜"인지는 마지막 날짜 뒤에 제목이 있는지로 가린다.
  const isTitle = (u: Unit | undefined): boolean => !!u && u.dates.length === 0 && u.cues.length > 0 && !DETAIL_LABEL.test(u.text);
  const lastDated = active.reduce((n, u, i) => (u.dates.length > 0 ? i : n), -1);
  const trailingTitle = !single && active[lastDated]!.cues.length === 0 && active.slice(lastDated + 1).some(isTitle);
  const dateFirst = new Set<number>();
  for (const [k, us] of byBlock) {
    const first = us.findIndex((u) => u.dates.length > 0);
    if (first >= 0 && us[first]!.cues.length === 0 && isTitle(us[first + 1]) && !us.slice(0, first).some(isTitle)) dateFirst.add(k);
  }
  const tabular = active.some((u) => u.dates.length === 0 && /[\t|]/.test(u.text) && /주차|시작일|(?<![가-힣])주(?=\s?[\t|])/.test(u.text));

  // 4. 날짜마다 후보를 만든다. 위에서 아래로 가며 가장 가까운 제목을 기억한다.
  const items: Item[] = [];
  let heading: Unit | null = null;
  let headingBlocks = new Set<Kind>();
  let headingBlock = -1;
  let ownBetween = false;
  let last: { date: string | null; kind: Kind; unit: Unit } | null = null;
  let datedBlock = -1;
  let since: Unit[] = [];

  active.forEach((u, index) => {
    if (u.dates.length === 0) {
      if (u.cues.length > 0 && !DETAIL_LABEL.test(u.text)) {
        // "과제 3 / 제출 마감일시 / 날짜"에서는 "과제 3"을 제목으로 남긴다.
        const label = u.cues.every((c) => c.generic) && heading !== null && !ownBetween;
        if (u.block !== headingBlock && !label) headingBlocks = new Set();
        if (!label) heading = u;
        headingBlock = u.block;
        ownBetween = false;
        datedBlock = -1;
        since = [];
        for (const k of kindsOf(u.cues)) headingBlocks.add(k);
      } else if (since.length < 30) {
        since.push(u);
      }
      return;
    }

    const lineUnits = bySentence.get(u.sentence)!;
    const context = single ? active : blockDates.get(u.block) === 1 ? byBlock.get(u.block)! : lineUnits;
    const multi = !single && countDates(lineUnits) > 1;
    const dependent = multi && lineUnits.some((x) => x.dates.length > 0 && x.cues.length === 0);
    const own = u.rest.replace(COURTESY, ' ');
    const ownCues = findCues(own);
    const said = own.replace(HARMLESS_CHANGE, ' ');
    const said2 = said.replace(NOT_LEFTOVER, ' ').replace(RE_SCOPE, ' ').replace(RE_PLACE, ' ');
    const unitChecks: string[] = [];
    if (LEFT_TIME.test(u.rest) || LEFT_NUMBER.test(said2)) unitChecks.push(MSG.leftover);
    if (SUSPICIOUS.test(said.replace(/안내(?=\s*[:\u0001(]|\s*$)/g, ' '))) unitChecks.push(MSG.notEvent);
    if (CANCELLED.test(said)) unitChecks.push(MSG.cancelled);
    if (UNSURE.test(said)) unitChecks.push(MSG.unsure);
    if (CHANGED_LINE.test(said)) unitChecks.push(MSG.changed);
    if (/전날|다음\s?날|당일\s?전|전까지|이후|이전/.test(said)) unitChecks.push(MSG.relation);
    const namedOnLine = byLine.get(u.line)!.some((x) => x.cues.some((c) => !c.generic));
    const starts = /시작/.test(said);
    const weekly = /주차|\d\s?주(?![가-힣])/.test(own);
    const arrival = ARRIVAL.test(own.replace(NOT_EVENT, ' '));
    const mentioned = new Set([...said.matchAll(/\(([일월화수목금토])\)/g)].map((m) => DAYS.indexOf(m[1]!)));
    const ownKinds = kindsOf(ownCues);
    const contextKinds = new Set<Kind>();
    for (const x of context) for (const c of x.cues) contextKinds.add(c.kind);
    const lineTimes = lineUnits.flatMap((x) => x.times);
    const scopeUnits = [u, ...(single ? active.filter((x) => x !== u) : [])];
    if (!single && !multi && blockDates.get(u.block) === 1) scopeUnits.push(...byBlock.get(u.block)!.filter((x) => x !== u));
    if (!single) scopeUnits.push(...followers(active, index));
    const found = new Map<Kind, ReturnType<typeof details>>();
    const odd = new Map<string | null, boolean>();
    const above = single ? active.slice(Math.max(0, index - 30), index) : since;

    for (const d of u.dates) {
      const checks: string[] = [...d.issues];
      const flag = (when: unknown, message: string): void => {
        if (when) checks.push(message);
      };
      const crowded = u.dates.length > 1;
      flag(crowded || dependent, MSG.mixed);

      // 종류
      let kind: Kind;
      let titleUnit = u;
      if (ownCues.length > 0) {
        kind = nearestKind([u], d, crowded) ?? 'assignment';
        flag(ownKinds.size > 1, MSG.bothKinds);
        if (ownCues.every((c) => c.generic)) {
          // "퀴즈 2 / 마감: 10/25"처럼 제목이 시험이면 시험의 마감이다.
          const parent = heading as Unit | null;
          const clear = parent && !ownBetween ? parent.cues.filter((c) => !c.generic) : [];
          if (clear.some((c) => c.kind === 'exam') || contextKinds.size > 1) flag(true, MSG.bothKinds);
          // "도서 반납 마감"처럼 마감이라는 말만으로는 과제인지 알 수 없다.
          flag(!ownCues.some((c) => c.word === '제출') && !WEAK_WORK.test(own.replace(/까지/g, '')) && !context.some((x) => x.cues.some((c) => !c.generic)) && clear.length === 0 && !namedOnLine, MSG.noKind);
          if (clear.length > 0 && parent) {
            if (kindsOf(clear).size === 1) kind = clear[0]!.kind;
            titleUnit = parent;
          }
        }
      } else {
        const parent = heading as Unit | null;
        const near = lineUnits.length > 1 ? nearestKind(lineUnits, d) : null;
        // 날짜 다음에 장소가 오고 그다음에 제목이 오기도 한다.
        const after = active.slice(index + 1, index + 4);
        const stop = after.findIndex((x) => x.dates.length > 0 || isTitle(x));
        const next = stop >= 0 ? after[stop] : undefined;
        const below = isTitle(next) && next!.block === u.block && (context.includes(next!) || dateFirst.has(u.block)) ? next! : null;
        const usable = parent !== null && !ownBetween && (single || contextKinds.size > 0 || datedBlock === -1 || datedBlock === u.block);
        if (last !== null && last.date === d.date && d.date !== null && !multi && last.unit.dates.length === 1 && (parent === null || ownBetween)) {
          // "중간고사(10/20)" 아래에 "일시: 10월 20일 …"로 다시 적은 경우
          kind = last.kind;
          titleUnit = last.unit;
          flag(contextKinds.size > 0 && !contextKinds.has(kind), MSG.bothKinds);
          flag(own.replace(FILLER, '') !== '', MSG.noKind);
        } else if (near !== null) {
          kind = near;
          titleUnit = lineUnits.find((x) => x.cues.some((c) => c.kind === near))!;
          flag(multi || contextKinds.size > 1, MSG.noKind);
          flag(SUSPICIOUS.test(titleUnit.rest.replace(COURTESY, ' ').replace(/안내|공지/g, '')), MSG.notEvent);
        } else if (parent !== null && !(below !== null && dateFirst.has(u.block))) {
          const parentKinds = kindsOf(parent.cues);
          kind = nearestKind([parent], newDate(parent.at + parent.rest.length, parent.at + parent.rest.length, null, 0, 0))!;
          titleUnit = parent;
          flag(parentKinds.size > 1 || headingBlocks.size > 1 || contextKinds.size > 1, MSG.bothKinds);
          flag(!usable, MSG.noKind);
          flag(trailingTitle, MSG.mixed);
          const title = parent.rest.replace(COURTESY, ' ').replace(/안내|공지/g, '');
          flag(SUSPICIOUS.test(title) || OTHER_EVENT.test(title) || UNSURE.test(title), MSG.notEvent);
          flag(parent.rest.length > 60, MSG.noKind);
        } else if (below !== null) {
          kind = nearestKind([below], d)!;
          titleUnit = below;
          flag(contextKinds.size > 1, MSG.bothKinds);
          flag(!single && blockDates.get(u.block) !== 1, MSG.mixed);
          const title = below.rest.replace(COURTESY, ' ');
          flag(own.replace(RE_PLACE, '').replace(FILLER, '') !== '' || SUSPICIOUS.test(title) || OTHER_EVENT.test(title), MSG.noKind);
        } else {
          const seen = nearestKind(context, d);
          const words = `${own} ${above.map((x) => x.rest).join(' ')}`.slice(0, 500);
          kind = seen ?? (WEAK_EXAM.test(own) ? 'exam' : WEAK_WORK.test(own) ? 'assignment' : WEAK_EXAM.test(words) ? 'exam' : WEAK_WORK.test(words) ? 'assignment' : 'exam');
          flag(true, MSG.noKind);
          if (last !== null && seen === null) {
            titleUnit = last.unit;
            kind = last.kind;
          }
        }
        flag(OTHER_EVENT.test(own) || above.some((x) => x.rest.length <= 40 && OTHER_EVENT.test(x.rest)), MSG.notEvent);
        flag(d.date === today, MSG.today);
      }
      flag(d.date === today && !single, MSG.today);

      const oddKey = ownCues.length > 0 ? `own/${kind}` : null;
      if (oddKey === null || !odd.has(oddKey)) odd.set(oddKey, oddNext(oddKey ? own : titleUnit.rest.replace(COURTESY, ' '), kind));
      flag(odd.get(oddKey), MSG.notEvent);

      // 날짜
      let date = d.date;
      let period = false;
      if (d.to && d.to.date !== d.date) {
        period = true;
        if (kind === 'assignment') date = d.to.date;
        else flag(true, MSG.examRange);
      }
      flag(weekly && (period || d.weekdays.length === 0), MSG.week);
      flag(tabular && (period || d.weekdays.length === 0), MSG.week);
      if (date !== null && d.year === null) {
        const y = Number(date.slice(0, 4));
        const jan = Number(date.slice(5, 7)) <= 2;
        flag([...years].some((x) => x !== y && !(jan && x === y - 1)), MSG.otherYear);
      }
      const tail = u.rest.slice((d.to ?? d).end - u.at, (d.to ?? d).end - u.at + 16).replace(/^\u0001+/, '');
      flag(/^\s?\)?\s?부터/.test(tail), MSG.start);
      flag(/^\s?\)?\s?주(?:간|에|\s|$)/.test(tail), MSG.week);
      if (/^\s?의?\s?(?:전날|하루\s?전)/.test(tail) && date !== null) {
        date = addDays(date, -1);
        checks.push(MSG.relation);
      }
      flag(/^\s?(?:전|이전|이후|후|다음\s?날|쯤|경|정도|즈음)(?![가-힣]*고사)/.test(tail), MSG.relation);
      flag(kind === 'exam' && /^\s?까지/.test(tail), MSG.relation);
      flag(period && /^\s?\)?\s?중(?!간)/.test(tail), MSG.mixed);

      // 시각
      const before = checks.length;
      let picked: TimeToken | null = null;
      let mine = u.times;
      if (crowded) {
        const nextStart = u.dates.find((x) => x.start > d.start)?.start ?? Infinity;
        const after = u.times.filter((x) => x.start >= d.start && x.start < nextStart);
        mine = after.length > 0 ? after : u.times.length === 1 ? u.times : [];
      }
      if (mine.length === 0 && multi) {
        // 같은 문장에 시각이 따로 있으면 이 일정의 시각일 수 있다.
        if (lineTimes.length > 0) {
          flag(true, MSG.sharedTime);
          if (lineTimes.length === 1 && (dependent || SHARED.test(u.text + lineUnits.at(-1)!.text))) picked = lineTimes[0]!;
        }
      }
      const pool: { t: TimeToken; from: Unit }[] = mine.map((t) => ({ t, from: u }));
      const others = context.filter((x) => x !== u && x.dates.length === 0 && !OFFICE.test(x.text) && (single || !multi));
      for (const x of others) {
        for (const t of x.times) pool.push({ t, from: x });
        flag(LEFT_TIME.test(x.rest) || (/시간|시각|일시/.test(x.rest) && LEFT_CLOCK.test(x.rest)), MSG.leftover);
        const odd = [...x.rest.matchAll(/([일월화수목금토])(?:요일|욜)/g)];
        flag(date !== null && odd.length > 0 && odd.some((m) => DAYS.indexOf(m[1]!) !== weekday(date!)) && (x.times.length > 0 || DATE_LABEL.test(x.rest)), MSG.dayOfWeek);
      }
      if (multi && !crowded) {
        const follow = lineUnits[lineUnits.indexOf(u) + 1];
        if (follow && follow.dates.length === 0 && follow.times.length > 0) {
          flag(true, MSG.sharedTime);
          if (pool.length === 0) picked = follow.times[0]!;
        }
      }
      flag(pool.length === 0 && LEFT_CLOCK.test(said2), MSG.leftover);
      if (pool.length > 0) {
        const distinct = new Set(pool.map((p) => `${p.t.value}/${p.t.issues.length > 0}`));
        const moved = pool.find(
          (p) => NEW_AFTER.test(p.from.text.slice(p.t.end - p.from.at, p.t.end - p.from.at + 8)) || /(?:→|⇒|->|=>)\s?$/.test(p.from.text.slice(0, p.t.start - p.from.at).slice(-4)),
        );
        const beforeDate = pool.filter((p) => p.from === u && p.t.start >= d.start);
        const chosen = ((changed || CHANGED_LINE.test(own)) && moved) || beforeDate[0] || pool.find((p) => p.from === u) || pool[0]!;
        picked = chosen.t;
        flag(distinct.size > 1, MSG.manyTimes);
        if (chosen.from !== u) {
          const s = chosen.from.rest;
          flag(ARRIVAL.test(s) || !(DETAIL_LABEL.test(chosen.from.text) || chosen.from.cues.length > 0 || /시작|진행|실시|일시|시간|시각/.test(s) || s.replace(FILLER, '') === ''), MSG.arrival);
          if (ARRIVAL.test(s) && !/시작/.test(s)) picked = null;
        }
        for (const p of pool) {
          const after = p.from.rest.slice(p.t.end - p.from.at, p.t.end - p.from.at + 10);
          flag(APPROX_AFTER.test(after) && !/^\s?(?:전|후)[가-힣]*고사/.test(after), MSG.approx);
          flag(/^\s?[.:;]?\s?\d{2}(?!\d|\s?(?:장|호|층|점|%|문|명|번|분|쪽|페이지|주|학점|개|강))/.test(after), MSG.badTime);
          flag(kind === 'assignment' && /^\s?부터/.test(after) && !(d.to && p.from === u && p.t.start < d.to.start), MSG.start);
          flag(kind === 'exam' && p.from === u && /~\s?$/.test(p.from.rest.slice(0, p.t.start - p.from.at).slice(-3)), MSG.arrival);
        }
        flag(arrival, MSG.arrival);
      }
      if (picked === null && !single) {
        const stray = [...(blockStray.get(u.block) ?? []), ...docStray];
        const all = stray.flatMap((x) => x.times);
        const following = active[index + 1];
        if (following && stray.includes(following) && following.times.length > 0) picked = following.times[0]!;
        else if (all.length === 1) picked = all[0]!;
      }
      flag(!single && ((blockDates.get(u.block)! > 1 && blockStray.has(u.block)) || docStray.length > 0), MSG.sharedTime);

      let time: string | null = null;
      if (picked !== null) {
        let t = picked;
        if (kind === 'assignment' && t.to) {
          // 날짜가 기간이면 물결표 뒤 시각, 같은 날이면 제출 시간의 끝이 마감이다.
          checks.push(MSG.timeRange, ...t.to.issues);
          if (t.to.value !== null) t = t.to;
        }
        if (d.to) {
          const last = u.times.filter((x) => x.start >= d.to!.start);
          const first = u.times.filter((x) => x.start < d.to!.start);
          if (kind === 'assignment') {
            if (last.length > 0) t = last[0]!;
            flag(last.length === 0 || last.length > 1 || first.length > 1, MSG.manyTimes);
          } else if (first.length > 0) t = first[0]!;
          // 기간의 앞뒤 시각은 서로 다른 것이 당연하다.
          if (kind === 'assignment' && last.length === 1 && first.length <= 1 && pool.every((p) => p.from === u)) {
            for (let i = checks.length - 1; i >= before; i--) if (checks[i] === MSG.manyTimes) checks.splice(i, 1);
          }
        }
        time = t.value;
        checks.push(...t.issues);
        if (kind === 'assignment' && t.bareHour !== null && t.bareHour >= 11) checks.push(MSG.ampm);
      }

      // 날짜가 있는 문장에 남은 수상한 말
      flag(kind === 'assignment' && starts, MSG.start);
      flag(date !== null && [...mentioned].some((w) => w !== weekday(date!)), MSG.dayOfWeek);
      flag(date !== null && spareDays.get(u.sentence)?.some((w) => w !== weekday(date!)), MSG.dayOfWeek);
      checks.push(...unitChecks);
      checks.push(...docChecks);
      if (date === null && checks.length === 0) checks.push(MSG.noDate);

      // 제목과 나머지
      let title = phrase(titleUnit, kind, d);
      const above1 = heading as Unit | null;
      if (/^(?:시험|과제)$/.test(title) && titleUnit === u && above1 && !ownBetween && above1.cues.some((c) => c.kind === kind && !c.generic)) {
        title = phrase(above1, kind, d);
      }
      if (titleUnit !== u && ownCues.length === 0) {
        const name = rowName(u);
        if (name && !title.includes(name)) title = `${name} ${title}`.trim();
      }
      if (titleUnit.cues.every((c) => c.generic)) {
        const named = byLine.get(u.line)!.find((x) => x.cues.some((c) => c.kind === kind && !c.generic));
        const from = named ?? (last !== null && last.kind === kind && last.unit.block === u.block ? last.unit : null);
        if (from) {
          titleUnit = from;
          title = phrase(from, kind, d);
        } else {
          const name = rowName(titleUnit);
          if (name.replace(/마감|제출|기한|일시|날짜|까지|\s/g, '').length >= 2) title = name;
        }
      }
      // 제목이 "중간고사"뿐이면 묶음의 첫 줄이나 앞말에서 과목 이름을 찾는다.
      if (/^(?:중간고사|기말고사|시험|퀴즈|과제|숙제|레포트|리포트|보고서)/.test(title)) {
        const first = byBlock.get(u.block)![0]!;
        const lone = first !== u && first.dates.length === 0 && first.cues.length === 0 && first.text.trim().length <= 20 && !DETAIL_LABEL.test(first.text) && !/안녕|[?!\t|]|공지|안내|학기/.test(first.text);
        const name = lone ? rowName(first) : titleUnit === u && !crowded ? rowName(u) : '';
        if (name && !title.includes(name) && findCues(name).length === 0) title = `${name} ${title}`;
      }
      let generic = titleUnit.cues.every((c) => c.generic);
      if (!title) {
        title = kind === 'exam' ? '시험' : '과제';
        generic = true;
      }
      if (!found.has(kind)) found.set(kind, details(scopeUnits, kind));
      items.push({ kind, title: title.slice(0, 80), date, time, ...found.get(kind)!, checks, unit: u, generic, parent: titleUnit !== u && /\d$/.test(title) ? titleUnit : null });
    }
    if (ownCues.length > 0) {
      ownBetween = true;
      const it = items.at(-1)!;
      last = { date: it.date, kind: it.kind, unit: u };
    }
    datedBlock = u.block;
    since = [];
  });

  return finish(items);
}

/** 날짜가 없는 다음 단위들. 새 제목이 나오면 멈춘다. */
function followers(units: Unit[], index: number): Unit[] {
  const out: Unit[] = [];
  for (let i = index + 1; i < units.length && out.length < 12; i++) {
    const u = units[i]!;
    if (u.dates.length > 0) break;
    if (u.cues.length > 0 && !DETAIL_LABEL.test(u.text) && u.line !== units[index]!.line) break;
    out.push(u);
  }
  return out;
}

/** 날짜, 시각, 단서를 빼면 남는 말이 없는 단위인가 */
const bare = (u: Unit): boolean =>
  u.rest.replace(COURTESY, '').replace(RE_CUE, '').replace(FILLER, '').replace(/안내|공지|봅니다|봐요|입니다|제출|하세요|해주세요|은|는|이|가|을|를/g, '') === '';

const plainTitle = (s: string): string => s.replace(/[^가-힣a-z0-9]/gi, '').toLowerCase();

/** 같은 일정을 두 번 적은 것은 합치고, 서로 어긋나는 것은 확인 필요로 둔다. */
function finish(items: Item[]): Candidate[] {
  const kept: Item[] = [];
  const bareUnits = new Map<Unit, boolean>();
  const isBare = (u: Unit): boolean => {
    if (!bareUnits.has(u)) bareUnits.set(u, bare(u));
    return bareUnits.get(u)!;
  };
  const byDate = new Map<string, Item[]>();
  for (const it of items) {
    const key = `${it.kind}/${it.date}`;
    const same = byDate.get(key) ?? [];
    const name = plainTitle(it.title);
    const twin = same.slice(-20).find((x) => {
      const other = plainTitle(x.title);
      return it.date !== null && (it.generic || x.generic || other.includes(name) || name.includes(other));
    });
    // 단서 말고 다른 말이 양쪽에 있으면 과목이 다를 수 있으니 하나로 줄이지 않는다.
    const repeated = twin && (isBare(twin.unit) || isBare(it.unit) || plainTitle(twin.title) === name && name.length > 4 && !it.generic);
    if (twin && repeated && (twin.time === null || it.time === null || twin.time === it.time)) {
      if (twin.time === null && it.time !== null) twin.time = it.time;
      if (it.title.length > twin.title.length && !it.generic) twin.title = it.title;
      twin.place ||= it.place;
      twin.scope ||= it.scope;
      twin.submitMethod ||= it.submitMethod;
      twin.checks.push(...it.checks);
      continue;
    }
    if (twin) {
      twin.checks.push(MSG.conflict);
      it.checks.push(MSG.conflict);
    }
    same.push(it);
    byDate.set(key, same);
    kept.push(it);
  }
  // "퀴즈 2" 하나에 날짜가 여러 개면 여는 날과 마감일이 섞였을 수 있다.
  const byParent = new Map<Unit, Item[]>();
  for (const it of kept) if (it.parent) byParent.set(it.parent, [...(byParent.get(it.parent) ?? []).slice(-50), it]);
  for (const group of byParent.values()) if (group.length > 1) for (const it of group) it.checks.push(MSG.mixed);
  const byTitle = new Map<string, Item>();
  for (const it of kept) {
    const key = `${it.kind}/${plainTitle(it.title)}`;
    const first = byTitle.get(key);
    if (first && first.date !== it.date) {
      first.checks.push(MSG.conflict);
      it.checks.push(MSG.conflict);
    } else if (!first) byTitle.set(key, it);
  }
  return kept.map(({ kind, title, date, time, place, scope, submitMethod, checks }) => ({
    kind, title, date, time, place, scope, submitMethod, checks: [...new Set(checks)],
  }));
}
