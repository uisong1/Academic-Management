// 캘린더 파일(.ics, RFC 5545)을 읽는다. 브라우저 안에서만 돌고 아무것도 보내지 않는다.
import { isRealDate } from './validate';
import { kstNow } from './kst';
import { MSG } from './parse/types';
import type { Kind } from './types';

export interface CalendarEvent {
  uid: string;
  title: string;
  course: string;
  kind: Kind;
  date: string;
  time: string | null;
  place: string;
  checks: string[];
}

export type CalendarFile =
  | { ok: true; events: CalendarEvent[]; skipped: string[] }
  | { ok: false; message: string };

export const MAX_ICS_BYTES = 2 * 1024 * 1024;
export const ICS_TOO_BIG = '파일이 2MB보다 커요. 캘린더에서 이번 학기 일정만 내보내 다시 골라 주세요.';
const MAX_EVENTS = 2000;

export const ICS_MSG = {
  floating: '시간대가 적혀 있지 않아 적힌 시각 그대로 읽었어요.',
  zone: '모르는 시간대라 적힌 시각 그대로 읽었어요.',
  repeat: '반복 일정이라 첫 날짜만 채웠어요.',
  todo: '시작과 마감이 함께 있어 시작 날짜로 채웠어요. 마감을 확인해 주세요.',
  cut: '글이 길어 잘라 넣었어요.',
} as const;

/**
 * 파일을 글로 바꾼다. 한글 한 글자의 바이트 중간에서 줄을 접는 파일이 있어서
 * 글로 바꾸기 전에 접힌 줄을 잇는다.
 */
export function decodeIcs(buffer: ArrayBuffer | ArrayBufferLike): string {
  const bytes = new Uint8Array(buffer);
  const out = new Uint8Array(bytes.length);
  let size = 0;
  for (let i = 0; i < bytes.length; i++) {
    const newline = bytes[i] === 13 && bytes[i + 1] === 10 ? 2 : bytes[i] === 10 ? 1 : 0;
    const next = bytes[i + newline];
    if (newline && (next === 32 || next === 9)) i += newline;
    else out[size++] = bytes[i]!;
  }
  return new TextDecoder().decode(out.subarray(0, size));
}

interface Property {
  params: Map<string, string>;
  value: string;
}
type Component = Map<string, Property>;

// 매개변수의 따옴표 안에는 ':'가 있을 수 있다.
const LINE = /^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:",]*)(?:,(?:"[^"]*"|[^;:",]*))*)*):(.*)$/;
const PARAM = /;([^=;:]+)=("[^"]*"|[^;]*)/g;

/** VEVENT와 VTODO의 칸을 모은다. 안에 든 VALARM 같은 것은 읽지 않는다. 짝이 안 맞으면 null. */
function components(text: string): { name: string; fields: Component }[] | null {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const stack: string[] = [];
  const found: { name: string; fields: Component }[] = [];
  let calendar = false;
  let fields: Component | null = null;
  for (const line of lines) {
    const match = LINE.exec(line);
    if (!match) continue;
    const name = match[1]!.toUpperCase();
    const value = match[3]!;
    if (name === 'BEGIN') {
      const component = value.trim().toUpperCase();
      if (stack.length === 0 && component !== 'VCALENDAR') return null;
      calendar = true;
      stack.push(component);
      if (stack.length === 2 && (component === 'VEVENT' || component === 'VTODO')) {
        fields = new Map();
        found.push({ name: component, fields });
      }
    } else if (name === 'END') {
      if (stack.pop() !== value.trim().toUpperCase()) return null;
      if (stack.length < 2) fields = null;
    } else if (fields && stack.length === 2) {
      const params = new Map(
        [...match[2]!.matchAll(PARAM)].map((each) => [each[1]!.toUpperCase(), each[2]!.replace(/^"|"$/g, '')]),
      );
      fields.set(name, { params, value });
    }
  }
  return calendar && stack.length === 0 ? found : null;
}

const unescape = (value: string) =>
  value
    .replace(/\\([\\;,nN])/g, (_, char: string) => (char === 'n' || char === 'N' ? '\n' : char))
    .replace(/[\s\x00-\x1F\x7F]+/g, ' ')
    .trim();

const textOf = (fields: Component, name: string) => unescape(fields.get(name)?.value ?? '');

/** 그 시간대의 벽시계 시각(UTC인 것처럼 센 값)을 실제 시각으로 바꾼다. 모르는 시간대면 RangeError. */
function zoned(wall: number, timeZone: string): number {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });
  const offset = (ms: number) => {
    const part = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute) - ms;
  };
  // 서머타임이 바뀌는 날을 위해 한 번 더 맞춘다.
  return wall - offset(wall - offset(wall));
}

function moment({ value, params }: Property): { date: string; time: string | null; check?: string } | null {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T([01]\d|2[0-3])([0-5]\d)[0-5]\d(Z)?)?$/.exec(value.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, utc] = match;
  const date = `${year}-${month}-${day}`;
  if (!isRealDate(date)) return null;
  if (!hour) return { date, time: null };
  const written = { date, time: `${hour}:${minute}` };
  const wall = Date.parse(`${date}T${written.time}:00Z`);
  if (utc) return kstNow(wall);
  const zone = params.get('TZID');
  if (!zone) return { ...written, check: ICS_MSG.floating };
  try {
    return kstNow(zoned(wall, zone));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { ...written, check: ICS_MSG.zone };
  }
}

const EXAM = /시험|고사|퀴즈|(?<![a-z])(exams?|quiz(zes)?|midterms?|finals?)(?![a-z])/i;
const ASSIGNMENT = /과제|제출|레포트|리포트|보고서|assignment|homework/i;

function toEvent(name: string, fields: Component): CalendarEvent | null {
  const start = fields.get('DTSTART');
  const source = start ?? fields.get('DUE') ?? fields.get('DTEND');
  const when = source && moment(source);
  if (!when) return null;

  const checks: string[] = [];
  const cut = (value: string, max: number) => {
    if (value.length <= max) return value;
    if (!checks.includes(ICS_MSG.cut)) checks.push(ICS_MSG.cut);
    return value.slice(0, max).trim();
  };
  const uid = textOf(fields, 'UID');
  const summary = textOf(fields, 'SUMMARY');
  const tagged = /^(.*\S)\s*\[([^[\]]+)\]$/.exec(summary);
  const title = tagged ? tagged[1]!.trim() : summary;

  const exam = EXAM.test(title);
  const assignment = ASSIGNMENT.test(title) || uid.startsWith('event-assignment');
  if (exam && assignment) checks.push(MSG.bothKinds);
  else if (!exam && !assignment) checks.push(MSG.noKind);
  if (when.check) checks.push(when.check);
  if (when.time === '00:00') checks.push(MSG.midnight);
  if (fields.has('RRULE') || fields.has('RDATE')) checks.push(ICS_MSG.repeat);
  const due = name === 'VTODO' && start ? fields.get('DUE') : undefined;
  if (due && due.value !== start!.value) checks.push(ICS_MSG.todo);

  return {
    uid,
    title: cut(title, 100),
    course: cut(tagged?.[2]?.trim() ?? '', 60),
    kind: exam && !assignment ? 'exam' : 'assignment',
    date: when.date,
    time: when.time,
    place: cut(textOf(fields, 'LOCATION'), 100),
    checks,
  };
}

const failed = (message: string): CalendarFile => ({ ok: false, message });

export function parseIcs(text: string): CalendarFile {
  if (new TextEncoder().encode(text).length > MAX_ICS_BYTES) return failed(ICS_TOO_BIG);
  const found = components(text);
  if (!found) {
    return failed('캘린더 파일이 아니거나 중간에 잘린 파일이에요. .ics 파일을 다시 내려받아 골라 주세요.');
  }
  if (found.length > MAX_EVENTS) {
    return failed(`일정이 ${MAX_EVENTS}개보다 많아요. 캘린더에서 이번 학기 일정만 내보내 다시 골라 주세요.`);
  }

  // 같은 UID가 여러 번이면 반복 중 한 회(RECURRENCE-ID)가 아닌 마지막 것을 쓴다.
  const chosen = new Map<string | number, (typeof found)[number]>();
  found.forEach((each, index) => {
    const key = textOf(each.fields, 'UID') || index;
    const kept = chosen.get(key);
    if (!kept || !each.fields.has('RECURRENCE-ID') || kept.fields.has('RECURRENCE-ID')) chosen.set(key, each);
  });

  const events: CalendarEvent[] = [];
  const skipped: string[] = [];
  for (const { name, fields } of chosen.values()) {
    const event = textOf(fields, 'STATUS').toUpperCase() === 'CANCELLED' ? null : toEvent(name, fields);
    if (event) events.push(event);
    else skipped.push(textOf(fields, 'SUMMARY').slice(0, 100) || '제목 없음');
  }
  if (events.length === 0) {
    return failed(
      skipped.length > 0
        ? '파일의 일정이 모두 취소됐거나 날짜가 없어요. 다른 파일을 고르거나 직접 입력해 주세요.'
        : '파일에 일정이 없어요. 기간을 넓혀 다시 내보내거나 다른 파일을 골라 주세요.',
    );
  }
  return { ok: true, events, skipped };
}
