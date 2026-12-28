import type { ItemInput } from '../../shared/types';

const FIELDS = ['kind', 'title', 'courseName', 'dueDate', 'dueTime', 'place', 'scope', 'submitMethod'] as const;

export const changedFields = (draft: ItemInput, original: ItemInput) =>
  FIELDS.filter((name) => draft[name] !== original[name]);
