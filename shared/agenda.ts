import { addDays, daysBetween, weekStart } from './kst';
import type { Item } from './types';

export interface Agenda {
  nextExam: Item | null;
  overdue: Item[];
  today: Item[];
  thisWeek: Item[];
  nextWeek: Item[];
  later: Item[];
  done: Item[];
  pastExams: Item[];
}

/** 시각 미정은 그날의 끝으로 본다. */
const dueKey = (item: Item) => `${item.dueDate} ${item.dueTime ?? '24:00'}`;

export function compareDue(a: Item, b: Item): number {
  const [left, right] = [dueKey(a), dueKey(b)];
  return left < right ? -1 : left > right ? 1 : 0;
}

export function buildAgenda(items: Item[], now: { date: string; time: string }): Agenda {
  const agenda: Agenda = {
    nextExam: null,
    overdue: [],
    today: [],
    thisWeek: [],
    nextWeek: [],
    later: [],
    done: [],
    pastExams: [],
  };
  const current = `${now.date} ${now.time}`;
  const nextMonday = addDays(weekStart(now.date), 7);
  const mondayAfter = addDays(nextMonday, 7);

  for (const item of [...items].sort(compareDue)) {
    if (item.done) agenda.done.push(item);
    else if (dueKey(item) < current) (item.kind === 'exam' ? agenda.pastExams : agenda.overdue).push(item);
    else {
      if (item.kind === 'exam') agenda.nextExam ??= item;
      if (item.dueDate === now.date) agenda.today.push(item);
      else if (item.dueDate < nextMonday) agenda.thisWeek.push(item);
      else if (item.dueDate < mondayAfter) agenda.nextWeek.push(item);
      else agenda.later.push(item);
    }
  }
  return agenda;
}

/** 남은 날은 D-7, 당일은 D-DAY, 지난 날은 D+2 */
export function dDay(date: string, today: string): string {
  const days = daysBetween(today, date);
  if (days === 0) return 'D-DAY';
  return days > 0 ? `D-${days}` : `D+${-days}`;
}

/** 오늘부터 시험이 2개 이상 겹치는 날 */
export function examClashes(items: Item[], today: string): { date: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const { kind, dueDate } of items) {
    if (kind === 'exam' && dueDate >= today) counts.set(dueDate, (counts.get(dueDate) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count >= 2)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, count]) => ({ date, count }));
}
