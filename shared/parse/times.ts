import { hhmm, MSG, punch, take, type TimeToken } from './types';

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

export function readTime(start: number, end: number, half: string, h: number, m: number, raw: string): TimeToken {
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

export function findTimes(line: string): { tokens: TimeToken[]; rest: string } {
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
  const joined: TimeToken[] = [];
  for (const t of tokens) {
    const prev = merged.at(-1);
    const gap = prev ? rest.slice(prev.end, t.start) : '';
    if (prev && !prev.to && t.start - prev.end < 12 && /^\s*(?:부터|에서)?\s*[(]?\s*[~-]\s*$|^\s*부터\s*$/.test(gap)) {
      prev.to = t;
      prev.end = t.end;
      joined.push(prev);
      // "9:00~10:15 PM"의 9시는 오후일 수 있다.
      if (prev.bareHour !== null && (t.meridiem === '오후' || t.meridiem === '밤' || t.meridiem === '저녁')) {
        prev.issues = [MSG.ampm];
        if (prev.value && prev.bareHour < 12) prev.value = hhmm(prev.bareHour + 12, Number(prev.value.slice(3)));
      }
      continue;
    }
    merged.push(t);
  }
  return { tokens: merged, rest: punch(rest, joined) };
}
