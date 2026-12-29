import type { ImportItem, ImportUpdate, ItemInput, Kind } from './types';

type Result<K extends string, T> = ({ ok: true } & Record<K, T>) | { ok: false; message: string };

/** 달력에 실제로 있는 'YYYY-MM-DD'인지 본다. */
export function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(s);
}

class Invalid extends Error {}

function text(label: string, max: number, required = false) {
  return (value: unknown): string => {
    if (typeof value !== 'string') throw new Invalid(`${label} 칸을 확인해 주세요.`);
    const trimmed = value.trim();
    if (required && !trimmed) throw new Invalid(`${label} 칸을 채워 주세요.`);
    if (trimmed.length > max) throw new Invalid(`${label} 칸은 ${max}자까지 쓸 수 있어요.`);
    return trimmed;
  };
}

const fields: { [K in keyof ItemInput]: (value: unknown) => ItemInput[K] } = {
  kind: (value): Kind => {
    if (value !== 'exam' && value !== 'assignment') throw new Invalid('시험인지 과제인지 골라 주세요.');
    return value;
  },
  title: text('제목', 100, true),
  courseName: text('과목', 60, true),
  dueDate: (value) => {
    if (typeof value !== 'string' || !isRealDate(value) || value < '2020' || value >= '2101') {
      throw new Invalid('날짜를 확인해 주세요.');
    }
    return value;
  },
  dueTime: (value) => {
    if (value === null) return null;
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Invalid('시각을 확인해 주세요.');
    return value;
  },
  place: text('장소', 100),
  scope: text('범위', 500),
  submitMethod: text('제출 방법', 200),
};

/** 비워 둘 수 있는 칸. */
const EMPTY = { dueTime: null, place: '', scope: '', submitMethod: '' };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 아는 칸만 검사해서 옮긴다. 모르는 칸은 버린다. */
function check(value: Record<string, unknown>): Partial<ItemInput> {
  const out: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(fields)) {
    if (value[name] !== undefined) out[name] = field(value[name]);
  }
  return out;
}

function attempt<K extends string, T>(key: K, value: unknown, run: (object: Record<string, unknown>) => T): Result<K, T> {
  try {
    if (!isObject(value)) throw new Invalid('요청 형식이 올바르지 않아요.');
    return { ok: true, [key]: run(value) } as Result<K, T>;
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, message: error.message };
    throw error;
  }
}

/** 새 일정. 완료 표시는 과제만 된다(새 일정은 언제나 미완료로 저장한다). */
export function validateItem(value: unknown): Result<'item', ItemInput> {
  return attempt('item', value, (object) => {
    const item: Record<string, unknown> = { ...EMPTY, ...check(object) };
    for (const name of ['kind', 'title', 'courseName', 'dueDate'] as const) {
      if (item[name] === undefined) fields[name](undefined);
    }
    if (item.kind === 'exam' && object.done === true) throw new Invalid('시험은 완료로 표시할 수 없어요.');
    return item as unknown as ItemInput;
  });
}

export type ItemPatch = Partial<ItemInput> & { done?: boolean };

/** 일정 수정. 보낸 칸만 검사한다. */
export function validatePatch(value: unknown): Result<'patch', ItemPatch> {
  return attempt('patch', value, (object) => {
    const patch: ItemPatch = check(object);
    if (object.done !== undefined) {
      if (typeof object.done !== 'boolean') throw new Invalid('완료 표시를 확인해 주세요.');
      patch.done = object.done;
    }
    if (Object.keys(patch).length === 0) throw new Invalid('바꿀 내용이 없어요.');
    if (patch.kind === 'exam' && patch.done) throw new Invalid('시험은 완료로 표시할 수 없어요.');
    return patch;
  });
}

export function validateCourseName(value: unknown): Result<'name', string> {
  return attempt('name', value, (object) => fields.courseName(object.name));
}

/** 가져오는 새 일정. 있으면 sourceKey까지 본다. */
export function validateImportItem(value: unknown): Result<'item', ImportItem> {
  const checked = validateItem(value);
  if (!checked.ok) return checked;
  const { sourceKey } = value as Record<string, unknown>;
  if (sourceKey === undefined) return checked;
  if (typeof sourceKey !== 'string' || !/^[0-9a-f]{64}$/.test(sourceKey)) {
    return { ok: false, message: '요청 형식이 올바르지 않아요.' };
  }
  return { ok: true, item: { ...checked.item, sourceKey } };
}

export function validateImportUpdate(value: unknown): Result<'update', ImportUpdate> {
  return attempt('update', value, ({ itemId, dueDate, dueTime }) => {
    if (typeof itemId !== 'string' || !itemId || itemId.length > 64) throw new Invalid('요청 형식이 올바르지 않아요.');
    return { itemId, dueDate: fields.dueDate(dueDate), dueTime: fields.dueTime(dueTime) };
  });
}
