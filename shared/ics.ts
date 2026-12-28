import { addDays } from './kst';
import type { Item } from './types';

const MINUTE = 60_000;
const MAX_LINE_BYTES = 75;

const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
const dateValue = (date: string) => date.replaceAll('-', '');

const escapeText = (value: string) =>
  value.replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');

const utf8Bytes = (char: string) => {
  const code = char.codePointAt(0)!;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};

/** 75바이트를 넘는 줄은 글자 중간을 자르지 않고 접는다. 이어지는 줄은 공백 한 칸으로 시작한다. */
function fold(line: string): string {
  let out = '';
  let size = 0;
  for (const char of line) {
    const bytes = utf8Bytes(char);
    if (size + bytes > MAX_LINE_BYTES) {
      out += '\r\n ';
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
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

/** 완료한 과제를 뺀 일정을 iCalendar(RFC 5545) 글로 만든다. */
export function toIcs(items: Item[], now: number): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//academic-management//schedule//KO',
    'CALSCALE:GREGORIAN',
    ...items.filter((item) => !item.done).flatMap((item) => event(item, now)),
    'END:VCALENDAR',
  ];
  return lines.map((line) => `${fold(line)}\r\n`).join('');
}
