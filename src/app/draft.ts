import type { ItemInput, Kind } from '../../shared/types';

const FIELDS = ['kind', 'title', 'courseName', 'dueDate', 'dueTime', 'place', 'scope', 'submitMethod'] as const;

export const changedFields = (draft: ItemInput, original: ItemInput) =>
  FIELDS.filter((name) => draft[name] !== original[name]);

const OPTIONAL = { place: 'exam', scope: 'exam', submitMethod: 'assignment' } as const;
export type OptionalField = keyof typeof OPTIONAL;

type Optional = Partial<Record<OptionalField, string>>;

/** 종류에 맞는 칸만 보인다. 처음부터 적혀 있던 칸은 종류와 달라도 보여 준다. */
export const showsField = (name: OptionalField, kind: Kind | null, original?: Optional) =>
  OPTIONAL[name] === kind || !!original?.[name];

/** 화면에 보이지 않는 칸을 비운다. */
export function onlyShown<T extends Required<Optional> & { kind: Kind | null }>(input: T, original?: Optional): T {
  const shown = { ...input };
  for (const name of Object.keys(OPTIONAL) as OptionalField[]) {
    if (!showsField(name, input.kind, original)) shown[name] = '' as T[OptionalField];
  }
  return shown;
}
