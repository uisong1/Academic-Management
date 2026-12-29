import { daysBetween, formatDate, kstNow } from './kst';
import type { Kind } from './types';

/** 알림을 보내는 때. 마감까지 남은 분. */
export const OFFSETS = [10080, 4320, 1440, 180] as const;
export type Offset = (typeof OFFSETS)[number];
/** 무료로 쓸 수 있는 하나 */
export const FREE_OFFSET: Offset = 1440;
export const OFFSET_LABELS: Record<Offset, string> = {
  10080: '7일 전',
  4320: '3일 전',
  1440: '하루 전',
  180: '3시간 전',
};

/** 시각 미정인 일정은 그날 이 시각을 기준으로 센다. */
export const UNTIMED = '09:00';
const MINUTE = 60_000;
/** 보낼 시각에서 이만큼까지 늦은 것은 보낸다. */
const LATE_MS = 30 * MINUTE;

/** 네 가지 가운데 겹치지 않게 고른 목록이면 큰 것부터 늘어놓아 주고, 아니면 null */
export function readOffsets(value: unknown): Offset[] | null {
  if (!Array.isArray(value) || new Set(value).size !== value.length) return null;
  const offsets = OFFSETS.filter((offset) => value.includes(offset));
  return offsets.length === value.length ? offsets : null;
}

export interface DueWindow {
  offset: Offset;
  date: string;
  from: string;
  to: string;
  /** 시각 미정인 일정도 이 안에 드는지 */
  untimed: boolean;
}

/** 지금 보낼 마감의 범위. 색인으로 찾을 수 있게 한국 날짜 하나씩으로 나눈다(자정을 걸치면 둘). */
export function dueWindows(now: number): DueWindow[] {
  return OFFSETS.flatMap((offset) => {
    const end = now + offset * MINUTE;
    // 마감은 분 단위라, 30분보다 조금이라도 더 늦은 분은 빼려고 올림한다.
    const first = kstNow(Math.ceil((end - LATE_MS) / MINUTE) * MINUTE);
    const last = kstNow(end);
    const parts =
      first.date === last.date
        ? [{ date: first.date, from: first.time, to: last.time }]
        : [
            { date: first.date, from: first.time, to: '23:59' },
            { date: last.date, from: '00:00', to: last.time },
          ];
    return parts.map((part) => ({
      ...part,
      offset,
      untimed: offset >= FREE_OFFSET && part.from <= UNTIMED && UNTIMED <= part.to,
    }));
  });
}

export interface ReminderMessage {
  title: string;
  body: string;
  /** 있으면 서비스 워커가 제목 앞의 "내일"을 받은 날에 맞게 고친다. */
  date?: string;
  /** 같은 tag의 알림은 새것이 앞의 것을 바꾼다. */
  tag: string;
}

export function reminderMessage(
  item: { id: string; kind: Kind; title: string; courseName: string; dueDate: string; dueTime: string | null; place: string },
  now: number,
): ReminderMessage {
  const days = daysBetween(kstNow(now).date, item.dueDate);
  const when = days === 0 ? '오늘' : days === 1 ? '내일' : `${days}일 뒤`;
  const due = `${formatDate(item.dueDate)} ${item.dueTime ?? '시각 미정'}`;
  return {
    title: `${when} ${item.kind === 'exam' ? '시험' : '과제'}: ${item.courseName} ${item.title}`,
    body: item.place ? `${due} · ${item.place}` : due,
    date: item.dueDate,
    tag: item.id,
  };
}

export const TEST_MESSAGE: ReminderMessage = {
  title: '알림을 켰어요',
  body: '마감 전에 이렇게 알려 드릴게요.',
  tag: 'test',
};
