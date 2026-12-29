import { describe, expect, it } from 'vitest';
import { buildAgenda, dDay, examClashes } from '../shared/agenda';
import type { Item } from '../shared/types';

const TODAY = '2027-04-13'; // 화요일
const now = { date: TODAY, time: '23:58' };

let serial = 0;
const item = (id: string, dueDate: string, dueTime: string | null = null, extra: Partial<Item> = {}): Item => ({
  id,
  courseId: `c${serial++}`,
  courseName: '운영체제',
  sourceKey: null,
  kind: 'assignment',
  title: id,
  dueDate,
  dueTime,
  place: '',
  scope: '',
  submitMethod: '',
  done: false,
  ...extra,
});
const exam = (id: string, dueDate: string, dueTime: string | null = null) => item(id, dueDate, dueTime, { kind: 'exam' });
const ids = (items: Item[]) => items.map(({ id }) => id);

describe('buildAgenda', () => {
  it('오늘 일정은 시각이 지났는지에 따라 나눈다', () => {
    const agenda = buildAgenda(
      [
        item('시각 없는 오늘', TODAY),
        item('23:59', TODAY, '23:59'),
        item('23:58', TODAY, '23:58'),
        item('23:57', TODAY, '23:57'),
        item('시각 없는 어제', '2027-04-12'),
        exam('09:00 시험', TODAY, '09:00'),
      ],
      now,
    );
    expect(ids(agenda.today)).toEqual(['23:58', '23:59', '시각 없는 오늘']);
    expect(ids(agenda.overdue)).toEqual(['시각 없는 어제', '23:57']);
    expect(ids(agenda.pastExams)).toEqual(['09:00 시험']);
    expect(agenda.nextExam).toBeNull();
  });

  it('완료한 과제는 날짜와 상관없이 done에만 있다', () => {
    const agenda = buildAgenda(
      [item('앞으로', '2027-04-20', null, { done: true }), item('지난', '2027-04-01', null, { done: true })],
      now,
    );
    expect(ids(agenda.done)).toEqual(['지난', '앞으로']);
    expect([...agenda.overdue, ...agenda.today, ...agenda.thisWeek, ...agenda.nextWeek, ...agenda.later]).toEqual([]);
  });

  it('주는 월요일에 시작한다', () => {
    const items = [
      item('일', '2027-04-18'),
      item('월', '2027-04-19'),
      item('다음 일', '2027-04-25'),
      item('그다음 월', '2027-04-26'),
    ];
    const tuesday = buildAgenda(items, now);
    expect(ids(tuesday.thisWeek)).toEqual(['일']);
    expect(ids(tuesday.nextWeek)).toEqual(['월', '다음 일']);
    expect(ids(tuesday.later)).toEqual(['그다음 월']);

    const sunday = buildAgenda(items, { date: '2027-04-18', time: '10:00' });
    expect(ids(sunday.today)).toEqual(['일']);
    expect(sunday.thisWeek).toEqual([]);
    expect(ids(sunday.nextWeek)).toEqual(['월', '다음 일']);
  });

  it('다음 시험은 안 지난 가장 이른 시험이고 목록에도 남는다', () => {
    const agenda = buildAgenda(
      [exam('시각 미정', '2027-04-20'), exam('오후', '2027-04-20', '15:00'), exam('지난', TODAY, '23:00')],
      now,
    );
    expect(agenda.nextExam?.id).toBe('오후');
    expect(ids(agenda.nextWeek)).toEqual(['오후', '시각 미정']);
  });

  it('받은 배열의 순서를 바꾸지 않는다', () => {
    const items = [item('b', '2027-05-02'), item('a', '2027-05-01')];
    buildAgenda(items, now);
    expect(ids(items)).toEqual(['b', 'a']);
  });
});

describe('dDay', () => {
  it.each([
    ['2027-04-20', 'D-7'],
    [TODAY, 'D-DAY'],
    ['2027-04-11', 'D+2'],
    ['2028-04-13', 'D-366'],
  ])('%s → %s', (date, expected) => expect(dDay(date, TODAY)).toBe(expected));
});

describe('examClashes', () => {
  it('오늘부터 같은 날 시험이 2개 이상인 날만 날짜순으로 알린다', () => {
    const items = [
      exam('a', '2027-04-21'),
      exam('b', '2027-04-21', '09:00'),
      exam('c', TODAY),
      exam('d', TODAY),
      exam('e', TODAY),
      exam('지난 1', '2027-04-12'),
      exam('지난 2', '2027-04-12'),
      exam('하나뿐', '2027-04-22'),
      item('과제', '2027-04-22'),
    ];
    expect(examClashes(items, TODAY)).toEqual([
      { date: TODAY, count: 3 },
      { date: '2027-04-21', count: 2 },
    ]);
  });
});
