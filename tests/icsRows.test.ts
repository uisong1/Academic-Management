import { describe, expect, it } from 'vitest';
import { parseIcs, type CalendarEvent } from '../shared/icsParse';
import { MSG } from '../shared/parse/types';
import type { Item } from '../shared/types';
import { freshRoom, sortEvents, toChanges, toFileRow } from '../src/app/icsRows';
import { rowState, saveError, toInputs } from '../src/app/importRows';
import { calendar, vevent } from './fixtures/calendars';

const key = (c: string) => c.repeat(64);
const event = ({ date = '2027-04-20', ...over }: Partial<CalendarEvent & { sourceKey: string }> = {}) => ({
  uid: 'u', sourceKey: key('a'), title: '과제 1', course: '자료구조', kind: 'assignment' as const,
  date, until: date, time: '23:59', place: '', checks: [], ...over,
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
    expect([sorted.same, sorted.past.map(({ date }) => date)]).toEqual([1, ['2027-03-31']]);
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
    expect(run('2027-03-01', '2027-03-02')).toMatchObject({ changed: [], past: [{ date: '2027-03-02' }] });
  });
  it.each([
    ['마감이 남은 할 일', ['BEGIN:VTODO', 'UID:1', 'SUMMARY:과제', 'DTSTART;VALUE=DATE:20270301', 'DUE;VALUE=DATE:20270405', 'END:VTODO'], 'ready'],
    ['아직 안 끝난 긴 일정', vevent('UID:1', 'SUMMARY:과제', 'DTSTART;VALUE=DATE:20270301', 'DTEND;VALUE=DATE:20270402'), 'check'],
    ['아직 안 끝난 시험 기간', vevent('UID:1', 'SUMMARY:시험', 'DTSTART;VALUE=DATE:20270330', 'DTEND;VALUE=DATE:20270403'), 'check'],
    ['횟수가 남은 매주 반복', vevent('UID:1', 'SUMMARY:과제', 'DTSTART;VALUE=DATE:20270304', 'RRULE:FREQ=WEEKLY;COUNT=10'), 'check'],
  ])('%s은 지난 것으로 빼지 않는다', (_name, block, state) => {
    const file = parseIcs(calendar(block));
    if (!file.ok) throw new Error(file.message);
    const sorted = sortEvents(file.events.map((each) => ({ ...each, sourceKey: key('a') })), [], TODAY);
    expect(sorted.past).toEqual([]);
    expect(sorted.fresh.map((each) => rowState(toFileRow('1', each)))).toEqual([state]);
  });
  it('이어지는 지난 일정은 지난 날짜라고 알린다. 이미 있던 것이면 바뀐 것으로 보인다', () => {
    const running = event({ date: '2027-03-01', until: '2027-04-10' });
    expect(sortEvents([running], [], TODAY).fresh[0]!.checks).toEqual([MSG.past]);
    expect(sortEvents([running], [item({ dueDate: '2027-02-20' })], TODAY)).toMatchObject({ past: [], changed: [{ checks: [MSG.past] }] });
  });
  it('끝난 반복은 뺀다', () => {
    expect(sortEvents([event({ date: '2027-03-01', until: '2027-03-31' })], [], TODAY)).toMatchObject({ fresh: [], past: [{}] });
  });
  it('바뀐 일정의 자리를 남기고, 새 일정은 하나라도 보인다', () => {
    expect([0, 1, 49, 50, 80].map(freshRoom)).toEqual([50, 49, 1, 1, 1]);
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
