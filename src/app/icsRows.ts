import type { CalendarEvent } from '../../shared/icsParse';
import { MSG } from '../../shared/parse/types';
import type { Item } from '../../shared/types';
import { MAX_IMPORT_ITEMS, row, type ImportRow } from './importRows';

export type FileEvent = CalendarEvent & { sourceKey: string };

/** 파일에서 날짜나 시각이 달라진 일정 */
export interface Change {
  item: Item;
  dueDate: string;
  dueTime: string | null;
  checks: string[];
}

export type ChangedRow = Change & { picked: boolean };

const order = (a: FileEvent, b: FileEvent) =>
  `${a.date} ${a.time ?? '24:00'}`.localeCompare(`${b.date} ${b.time ?? '24:00'}`);

/** 파일의 일정을 새것, 바뀐 것, 이미 있는 것, 지난 것으로 나눈다. sourceKey가 빈 일정은 견줄 수 없어 새것이다. */
export function sortEvents(events: FileEvent[], items: Item[], today: string) {
  const known = new Map(items.flatMap((item) => (item.sourceKey ? [[item.sourceKey, item] as const] : [])));
  // 이 앱에서 내보낸 파일의 UID. 내보낸 뒤 앱에서 고쳤을 수 있어 날짜와 시각을 견주지 않는다.
  const exported = new Set(items.map(({ id }) => `${id}@academic-management`));
  const fresh: FileEvent[] = [];
  const changed: Change[] = [];
  let same = 0;
  const past: FileEvent[] = [];
  for (const read of [...events].sort(order)) {
    // 반복이나 긴 일정은 시작이 지났어도 남은 날이 있을 수 있다.
    const over = read.until < today;
    const event = read.date < today ? { ...read, checks: [...read.checks, MSG.past] } : read;
    const item = event.sourceKey ? known.get(event.sourceKey) : undefined;
    if (exported.has(event.uid)) same++;
    else if (!item) {
      if (over) past.push(event);
      else fresh.push(event);
    } else if (item.dueDate === event.date && item.dueTime === event.time) same++;
    else if (item.dueDate < today && over) past.push(event);
    else {
      // 종류는 저장한 것을 그대로 두므로 종류를 묻지 않는다.
      const checks = event.checks.filter((message) => message !== MSG.bothKinds && message !== MSG.noKind);
      changed.push({ item, dueDate: event.date, dueTime: event.time, checks });
    }
  }
  return { fresh, changed, same, past };
}

/** 새 일정을 몇 개까지 보일지. 바뀐 일정과 함께 한 번에 저장할 수 있게 자리를 남긴다. */
export const freshRoom = (changed: number) => Math.max(1, MAX_IMPORT_ITEMS - changed);

/** 처음에는 아무것도 고르지 않는다. 직접 고친 날짜를 확인 없이 되돌리지 않는다. */
export const toChanges = (changed: Change[]): ChangedRow[] => changed.map((each) => ({ ...each, picked: false }));

export const toFileRow = (id: string, event: FileEvent): ImportRow => ({
  ...row(
    id,
    {
      kind: event.kind,
      title: event.title,
      courseName: event.course,
      dueDate: event.date,
      dueTime: event.time,
      place: event.place,
      scope: '',
      submitMethod: '',
    },
    event.checks,
  ),
  sourceKey: event.sourceKey || undefined,
});
