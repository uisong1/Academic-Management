import { ICS_MSG, isEndCheck } from '../../shared/icsParse';
import { MSG, type Candidate } from '../../shared/parse/types';
import type { ImportItem, ItemInput, Kind } from '../../shared/types';
import { validateItem } from '../../shared/validate';
import { onlyShown } from './draft';

/** 서버가 한 번에 받는 개수 */
export const MAX_IMPORT_ITEMS = 50;

/** 확인하는 중인 칸. 종류를 아직 안 고른 줄이 있고, 과목이 비면 위에 적은 과목을 쓴다. */
export type RowInput = Omit<ItemInput, 'kind'> & { kind: Kind | null };

export interface ImportRow {
  id: string;
  input: RowInput;
  /** 처음 읽은 값. 고쳤는지 견준다. */
  read: RowInput;
  /** 확인이 필요한 까닭 */
  checks: string[];
  confirmed: boolean;
  removed: boolean;
  /** 시각을 적다 말았다. 칸의 값은 비어 있어서 화면을 벗어나도 여기에 남긴다. */
  timeIncomplete?: boolean;
  /** 손으로 넣은 줄이면 보고 적을 원문 */
  source?: string;
  /** 캘린더 파일에서 온 줄 */
  sourceKey?: string;
}

/** ready만 저장된다. check는 확인을 기다리고, blocked는 칸이 비었거나 틀렸다. */
export type RowState = 'ready' | 'check' | 'blocked' | 'removed';

export const row = (id: string, read: RowInput, checks: string[], source?: string): ImportRow => ({
  id,
  input: read,
  read,
  checks,
  confirmed: false,
  removed: false,
  source,
});

export const toRow = (id: string, found: Candidate): ImportRow =>
  row(
    id,
    {
      kind: found.kind,
      title: found.title,
      courseName: '',
      dueDate: found.date ?? '',
      dueTime: found.time,
      place: found.place,
      scope: found.scope,
      submitMethod: found.submitMethod,
    },
    found.checks,
  );

export const blankRow = (id: string, source: string): ImportRow =>
  row(
    id,
    { kind: null, title: '', courseName: '', dueDate: '', dueTime: null, place: '', scope: '', submitMethod: '' },
    [],
    source,
  );

export const editRow = (target: ImportRow, change: Partial<RowInput>): ImportRow => ({
  ...target,
  input: { ...target.input, ...change },
  // 시각 값이 바뀌었으면 다시 적었거나 비운 것이다.
  timeIncomplete: 'dueTime' in change ? false : target.timeIncomplete,
});

// 어느 칸을 고쳐야 풀리는 까닭인지. 여기 없는 까닭은 모두 날짜에 걸린 것이다.
// 시각만 고쳤는데 날짜 확인까지 풀리면 틀린 날짜가 그대로 저장된다.
const NEEDS = new Map<string, readonly ('kind' | 'dueDate' | 'dueTime')[]>([
  ...[MSG.midnight, MSG.ampm, MSG.badTime, MSG.approx, MSG.manyTimes, MSG.timeRange, MSG.sharedTime, MSG.arrival].map(
    (message) => [message, ['dueTime']] as const,
  ),
  ...[MSG.bothKinds, MSG.noKind].map((message) => [message, ['kind']] as const),
  ...[MSG.leftover, MSG.conflict, ICS_MSG.floating, ICS_MSG.zone].map(
    (message) => [message, ['dueDate', 'dueTime']] as const,
  ),
]);

function needsOf(message: string) {
  if (isEndCheck(message)) return ['dueDate', 'dueTime'] as const;
  return NEEDS.get(message) ?? (['dueDate'] as const);
}

const isGoodDate = (date: string) =>
  validateItem({ kind: 'exam', title: '-', courseName: '-', dueDate: date }).ok;

/** 아직 고치지 않은 까닭 */
export function openChecks({ input, read, checks }: ImportRow): string[] {
  const fixed = {
    kind: input.kind !== read.kind,
    dueDate: input.dueDate !== read.dueDate && isGoodDate(input.dueDate),
    dueTime: input.dueTime !== read.dueTime,
  };
  // 잘린 글은 어느 칸인지 알 수 없어 "이대로 맞아요"로만 풀린다.
  return checks.filter((message) => message === ICS_MSG.cut || !needsOf(message).every((name) => fixed[name]));
}

/** 확인만으로는 저장할 수 없는 문제 */
export function problemOf({ input, timeIncomplete }: ImportRow): string | null {
  if (!input.kind) return '시험인지 과제인지 골라 주세요.';
  if (!input.dueDate) return '날짜를 골라 주세요.';
  if (timeIncomplete) return '시각을 끝까지 적거나 비워 주세요.';
  // 과목은 위 칸과 함께 저장할 때 본다.
  const checked = validateItem({ ...input, courseName: input.courseName.trim() || '-' });
  return checked.ok ? null : checked.message;
}

export function rowState(target: ImportRow): RowState {
  if (target.removed) return 'removed';
  if (problemOf(target)) return 'blocked';
  return target.confirmed || openChecks(target).length === 0 ? 'ready' : 'check';
}

export function countRows(rows: ImportRow[]): Record<RowState, number> {
  const counts = { ready: 0, check: 0, blocked: 0, removed: 0 };
  for (const each of rows) counts[rowState(each)]++;
  return counts;
}

const readyRows = (rows: ImportRow[]) => rows.filter((each) => rowState(each) === 'ready');

/** 저장할 수 있는 줄만 서버로 보낼 모양으로 바꾼다. */
export const toSaves = (rows: ImportRow[], course: string): { id: string; item: ImportItem }[] =>
  readyRows(rows).map(({ id, input, read, sourceKey }) => {
    const checked = validateItem({ ...onlyShown(input, read), courseName: input.courseName.trim() || course });
    if (!checked.ok) throw new Error(checked.message);
    return { id, item: sourceKey ? { ...checked.item, sourceKey } : checked.item };
  });

export const toInputs = (rows: ImportRow[], course: string): ImportItem[] =>
  toSaves(rows, course).map(({ item }) => item);

/** 지금 저장할 수 없는 까닭과 고칠 곳. updates는 바꾸기로 고른 일정 수다. */
export function saveError(
  rows: ImportRow[],
  course: string,
  updates = 0,
): { field: 'rows' | 'course'; message: string } | null {
  const ready = readyRows(rows);
  const total = ready.length + updates;
  if (total === 0) {
    const message =
      rows.length > 0 ? '저장할 수 있는 줄이 없어요. 위의 줄을 먼저 확인해 주세요.' : '바꿀 일정을 골라 주세요.';
    return { field: 'rows', message };
  }
  if (total > MAX_IMPORT_ITEMS) {
    return {
      field: 'rows',
      message: `한 번에 ${MAX_IMPORT_ITEMS}개까지 저장할 수 있어요. ${total - MAX_IMPORT_ITEMS}개를 빼 주세요.`,
    };
  }
  if (!course.trim() && ready.some(({ input }) => !input.courseName.trim())) {
    return { field: 'course', message: '과목을 적어 주세요.' };
  }
  return null;
}
