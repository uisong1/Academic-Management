import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../shared/icsParse';
import type { Item } from '../shared/types';
import { sortEvents, toChanges, toFileRow } from '../src/app/icsRows';
import { rowState, saveError, toInputs } from '../src/app/importRows';

const key = (c: string) => c.repeat(64);
const event = (over: Partial<CalendarEvent & { sourceKey: string }> = {}) => ({
  uid: 'u', sourceKey: key('a'), title: '과제 1', course: '자료구조', kind: 'assignment' as const,
  date: '2027-04-20', time: '23:59', place: '', checks: [], ...over,
});
const item = (over: Partial<Item> = {}): Item => ({
  id: 'i1', courseId: 'c1', sourceKey: key('a'), done: false, kind: 'assignment', title: '과제 1', courseName: '자료구조',
  dueDate: '2027-04-20', dueTime: '23:59', place: '', scope: '', submitMethod: '', ...over,
});
const TODAY = '2027-04-01';

describe('파일의 일정 나누기', () => {
  it('새것, 바뀐 것, 같은 것, 지난 것', () => {
    const items = [item(), item({ id: 'i2', sourceKey: key('b') })];
    const sorted = sortEvents(
      [
        event(),
        event({ sourceKey: key('b'), time: null }),
        event({ sourceKey: key('c'), date: TODAY }),
        event({ sourceKey: key('d'), date: '2027-03-31' }),
      ],
      items,
      TODAY,
    );
    expect(sorted.fresh.map(({ sourceKey }) => sourceKey)).toEqual([key('c')]);
    expect(sorted.changed).toEqual([{ item: items[1], dueDate: '2027-04-20', dueTime: null, checks: [] }]);
    expect([sorted.same, sorted.past]).toEqual([1, 1]);
  });
  it('완료한 과제, 사용자가 날짜를 고친 일정도 바뀐 것이고 자동으로 고르지 않는다', () => {
    const edited = item({ done: true, dueDate: '2027-04-25' });
    const { changed } = sortEvents([event()], [edited], TODAY);
    expect(toChanges(changed)).toEqual([expect.objectContaining({ item: edited, picked: false })]);
  });
  it('지난 일정이 앞날로, 앞날 일정이 지난날로 옮겨진 것은 알리고, 둘 다 지난 것은 뺀다', () => {
    const run = (from: string, to: string) => sortEvents([event({ date: to })], [item({ dueDate: from })], TODAY);
    expect(run('2027-03-01', '2027-04-02').changed).toHaveLength(1);
    expect(run('2027-04-02', '2027-03-01').changed).toHaveLength(1);
    expect(run('2027-03-01', '2027-03-02')).toMatchObject({ changed: [], past: 1 });
  });
  it('UID가 없는 일정은 언제나 새것이다', () => {
    expect(sortEvents([event({ uid: '', sourceKey: '' })], [item({ sourceKey: null })], TODAY).fresh).toHaveLength(1);
  });
  it('이 앱에서 내보낸 일정을 다시 올리면 이미 있는 일정이다', () => {
    const own = event({ uid: 'i1@academic-management', sourceKey: key('z'), time: '23:29' });
    expect(sortEvents([own], [item({ sourceKey: null })], TODAY)).toMatchObject({ fresh: [], changed: [], same: 1 });
  });
  it('새 일정은 가까운 날짜 순이다', () => {
    const { fresh } = sortEvents(
      [event({ sourceKey: key('b'), date: '2027-05-01' }), event({ sourceKey: key('c'), time: null }), event()],
      [],
      TODAY,
    );
    expect(fresh.map(({ date, time }) => [date, time])).toEqual([
      ['2027-04-20', '23:59'],
      ['2027-04-20', null],
      ['2027-05-01', '23:59'],
    ]);
  });
});

describe('파일에서 만든 줄', () => {
  it('과목과 sourceKey가 저장할 일정에 담긴다. UID가 없으면 sourceKey도 없다', () => {
    const rows = [toFileRow('1', event()), toFileRow('2', event({ uid: '', sourceKey: '', course: '', title: '과제 2' }))];
    expect(rows.map(rowState)).toEqual(['ready', 'ready']);
    const [a, b] = toInputs(rows, '운영체제');
    expect(a).toMatchObject({ courseName: '자료구조', sourceKey: key('a') });
    expect(b).toMatchObject({ courseName: '운영체제' });
    expect(b).not.toHaveProperty('sourceKey');
  });
  it('바꿀 것만 골라도 저장할 수 있고, 합쳐서 50개까지다', () => {
    expect(saveError([], '', 1)).toBeNull();
    expect(saveError([], '', 0)).not.toBeNull();
    expect(saveError([toFileRow('1', event())], '', 50)?.message).toContain('1개를 빼');
  });
});
