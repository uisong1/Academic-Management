import { addDays } from './kst';
import type { Item } from './types';

const MINUTE = 60_000;
const MAX_LINE_BYTES = 75;

const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const dateValue = (date: string) => date.replaceAll('-', '');

/** 줄바꿈(유니코드 줄 구분 포함)은 `\n`으로 쓰고, 탭을 뺀 나머지 제어 문자는 지운다. */
const escapeText = (value: string) =>
  value
    .replace(/[\\;,]/g, '\\$&')
    .replace(/\r\n|[\r\n\u0085\u2028\u2029]/g, '\\n')
    .replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '');

const utf8Bytes = (char: string) => {
  const code = char.codePointAt(0)!;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};

/** 75바이트를 넘는 줄은 글자 중간을 자르지 않고 접는다. 이어지는 줄은 공백 한 칸으로 시작한다. */
function fold(line: string): string {
  // UTF-16 한 칸은 UTF-8로 3바이트를 넘지 않는다.
  if (line.length * 3 <= MAX_LINE_BYTES) return line;
  const chunks: string[] = [];
  // 영문과 숫자뿐이면 한 글자가 1바이트라, 글자를 하나씩 세지 않는다.
  if (!/[^\x00-\x7F]/.test(line)) {
    if (line.length <= MAX_LINE_BYTES) return line;
    chunks.push(line.slice(0, MAX_LINE_BYTES));
    for (let at = MAX_LINE_BYTES; at < line.length; at += MAX_LINE_BYTES - 1) {
      chunks.push(line.slice(at, at + MAX_LINE_BYTES - 1));
    }
    return chunks.join('\r\n ');
  }
  let start = 0;
  let end = 0;
  let size = 0;
  for (const char of line) {
    const bytes = utf8Bytes(char);
    if (size + bytes > MAX_LINE_BYTES) {
      chunks.push(line.slice(start, end));
      start = end;
      size = 1;
    }
    end += char.length;
    size += bytes;
  }
  chunks.push(line.slice(start));
  return chunks.join('\r\n ');
}

function times({ kind, dueDate, dueTime }: Item): string[] {
  if (dueTime === null) {
    return [`DTSTART;VALUE=DATE:${dateValue(dueDate)}`, `DTEND;VALUE=DATE:${dateValue(addDays(dueDate, 1))}`];
  }
  const due = Date.parse(`${dueDate}T${dueTime}:00+09:00`);
  // 시험은 그 시각부터 1시간, 과제는 마감 시각에 끝나는 30분.
  const [start, end] = kind === 'exam' ? [due, due + 60 * MINUTE] : [due - 30 * MINUTE, due];
  return [`DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`];
}

function event(item: Item, now: number): string[] {
  const summary = `[${item.kind === 'exam' ? '시험' : '과제'}] ${item.courseName} ${item.title}`;
  const description = [item.scope && `범위: ${item.scope}`, item.submitMethod && `제출 방법: ${item.submitMethod}`]
    .filter(Boolean)
    .join('\n');
  return [
    'BEGIN:VEVENT',
    `UID:${item.id}@academic-management`,
    `DTSTAMP:${utcStamp(now)}`,
    ...times(item),
    `SUMMARY:${escapeText(summary)}`,
    ...(item.place ? [`LOCATION:${escapeText(item.place)}`] : []),
    ...(description ? [`DESCRIPTION:${escapeText(description)}`] : []),
    'END:VEVENT',
  ];
}

/** 구독하는 캘린더 앱에 이름과 새로 읽는 간격을 알린다. */
const SUBSCRIPTION_HEADERS = [
  'X-WR-CALNAME:시험과제 달력',
  'REFRESH-INTERVAL;VALUE=DURATION:PT6H',
  'X-PUBLISHED-TTL:PT6H',
];

/** RFC 5545는 달력에 구성 요소가 하나는 있어야 한다. 일정이 없는 구독도 읽히게 늘 넣는다. */
const SEOUL_TIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Seoul',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0900',
  'TZOFFSETTO:+0900',
  'TZNAME:KST',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/** 완료한 과제를 뺀 일정을 iCalendar(RFC 5545) 글로 만든다. subscription이면 구독용 줄과 시간대를 더한다. */
export function toIcs(items: Item[], now: number, { subscription = false } = {}): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//academic-management//schedule//KO',
    'CALSCALE:GREGORIAN',
    ...(subscription ? [...SUBSCRIPTION_HEADERS, ...SEOUL_TIMEZONE] : []),
    ...items.filter((item) => !item.done).flatMap((item) => event(item, now)),
    'END:VCALENDAR',
  ];
  return lines.map((line) => `${fold(line)}\r\n`).join('');
}
