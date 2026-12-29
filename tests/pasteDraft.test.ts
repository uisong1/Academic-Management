import { describe, expect, it } from 'vitest';
import { MSG } from '../shared/parse/types';
import type { Item } from '../shared/types';
import { row } from '../src/app/importRows';
import { EMPTY_PASTE, afterImport, liveCount, withoutSaved, type PasteDraft } from '../src/app/pasteDraft';

const input = {
  kind: 'exam' as const, title: '퀴즈', courseName: '', dueDate: '2027-04-20', dueTime: '15:00', place: '', scope: '', submitMethod: '',
};
const ready = row('ready', input, []);
const check = row('check', input, [MSG.ampm]);
const blocked = row('blocked', { ...input, dueDate: '' }, []);
const removed = { ...check, id: 'removed', removed: true };
const change = (id: string, picked: boolean) => ({ item: { id } as Item, dueDate: '2027-04-21', dueTime: null, checks: [], picked });
const draft: PasteDraft = {
  ...EMPTY_PASTE,
  step: 'rows',
  course: '자료구조',
  unsure: true,
  rows: [ready, check, blocked, removed],
  skipped: [{ line: '뺀 줄', added: false }],
  open: ['ready', 'check'],
  changed: [change('picked', true), change('left', false)],
};

describe('가져온 뒤 남은 줄', () => {
  it('확인할 줄과 고르지 않은 바뀐 일정만 남긴다', () => {
    const next = afterImport(draft, 2)!;
    expect(next.rows.map(({ id }) => id)).toEqual(['check', 'blocked']);
    expect(next.changed.map(({ item }) => item.id)).toEqual(['left']);
    expect(next).toMatchObject({ step: 'left', saved: 2, unsure: false, course: '자료구조', skipped: [], open: ['check'] });
  });
  it('확인할 줄이 없으면 남기지 않는다', () => {
    expect(afterImport({ ...draft, rows: [ready, removed] }, 2)).toBeNull();
  });
  it('저장한 줄은 하나씩 빠지고 저장한 수가 는다', () => {
    const left = afterImport(draft, 2)!;
    const next = withoutSaved(withoutSaved(left, 'check'), 'left');
    expect([next.rows.map(({ id }) => id), next.changed, next.saved]).toEqual([['blocked'], [], 4]);
  });
  it('닫기 전에 물을 것은 빼지 않은 줄과 바꾸려고 고른 일정이다', () => {
    expect(liveCount(draft)).toBe(4);
    expect(liveCount({ ...draft, rows: [removed], changed: [change('left', false)] })).toBe(0);
  });
});
