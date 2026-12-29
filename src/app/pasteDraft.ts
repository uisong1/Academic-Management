import type { ChangedRow } from './icsRows';
import { rowState, type ImportRow } from './importRows';

/** 붙여넣은 글이나 고른 파일에서 읽어 고치던 줄. 화면의 메모리에만 두고 어디에도 저장하지 않는다. */
export interface PasteDraft {
  /** left: 가져온 뒤, 확인하지 않아 남은 줄만 보인다. 하나씩 추가하므로 가져오기 횟수를 쓰지 않는다. */
  step: 'text' | 'rows' | 'left';
  text: string;
  course: string;
  /** 지금 줄을 읽어 낸 글. 글이 그대로면 고치던 줄을 다시 보여 준다. */
  readText: string | null;
  /** 가져오기 번호. 다시 시도해도 바꾸지 않아서 두 번 저장되지 않는다. */
  importId: string;
  rows: ImportRow[];
  skipped: { line: string; added: boolean }[];
  open: string[];
  /** 응답을 받지 못해 저장됐는지 모른다. 알 때까지 줄을 고치지 못하게 한다. */
  unsure: boolean;
  /** 줄을 캘린더 파일에서 읽었으면 그 결과. past와 skipped는 뺀 일정의 제목이다. */
  file: { skipped: string[]; past: string[]; same: number; more: number } | null;
  /** 파일에서 날짜나 시각이 달라진 일정 */
  changed: ChangedRow[];
  /** left에서 지금까지 저장한 수 */
  saved: number;
}

export const EMPTY_PASTE: PasteDraft = {
  step: 'text',
  text: '',
  course: '',
  readText: null,
  importId: '',
  rows: [],
  skipped: [],
  open: [],
  unsure: false,
  file: null,
  changed: [],
  saved: 0,
};

/** 가져오기에 성공한 뒤 확인하지 않은 줄이 있으면 그것만 남긴다. 없으면 null. */
export function afterImport(draft: PasteDraft, saved: number): PasteDraft | null {
  const rows = draft.rows.filter((row) => ['check', 'blocked'].includes(rowState(row)));
  if (rows.length === 0) return null;
  return {
    ...draft,
    step: 'left',
    rows,
    changed: draft.changed.filter(({ picked }) => !picked),
    skipped: [],
    open: draft.open.filter((id) => rows.some((row) => row.id === id)),
    unsure: false,
    saved,
  };
}

/** 하나를 저장할 때마다 그 줄이나 바뀐 일정을 뺀다. */
export const withoutSaved = (draft: PasteDraft, id: string): PasteDraft => ({
  ...draft,
  rows: draft.rows.filter((row) => row.id !== id),
  changed: draft.changed.filter(({ item }) => item.id !== id),
  unsure: false,
  saved: draft.saved + 1,
});

/** 아직 저장하지 않은 줄과, 바꾸려고 고른 일정의 수 */
export const liveCount = ({ rows, changed }: PasteDraft) =>
  rows.filter(({ removed }) => !removed).length + changed.filter(({ picked }) => picked).length;
