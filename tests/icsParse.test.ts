import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ICS_MSG, decodeIcs, parseIcs } from '../shared/icsParse';
import { toIcs } from '../shared/ics';
import { MSG } from '../shared/parse/types';
import type { Item } from '../shared/types';
import { calendar, one, vevent } from './fixtures/calendars';

const events = (text: string) => {
  const file = parseIcs(text);
  if (!file.ok) throw new Error(file.message);
  return file.events;
};
const first = (text: string) => events(text)[0]!;
const when = (start: string) => {
  const { date, time, checks } = first(one('과제', start));
  return [date, time, checks];
};

describe('날짜와 시각', () => {
  // 기기 시간대와 상관없이 같아야 한다.
  const zone = process.env.TZ;
  beforeAll(() => void (process.env.TZ = 'America/Los_Angeles'));
  afterAll(() => void (process.env.TZ = zone));

  it('Z는 한국 시간으로 바꾼다', () => {
    expect(when('DTSTART:20270420T145900Z')).toEqual(['2027-04-20', '23:59', []]);
  });
  it('자정 마감은 확인이 필요하다', () => {
    expect(when('DTSTART:20270420T150000Z')).toEqual(['2027-04-21', '00:00', [MSG.midnight]]);
  });
  it('서울 시간대는 그대로 읽고, 따옴표가 있어도 같다', () => {
    expect(when('DTSTART;TZID=Asia/Seoul:20270420T235900')).toEqual(['2027-04-20', '23:59', []]);
    expect(when('DTSTART;TZID="Asia/Seoul":20270420T235900')).toEqual(['2027-04-20', '23:59', []]);
  });
  it('다른 시간대는 서머타임까지 셈해 바꾼다', () => {
    // 뉴욕은 겨울에 UTC-5, 여름에 UTC-4다.
    expect(when('DTSTART;TZID=America/New_York:20270115T090000')).toEqual(['2027-01-15', '23:00', []]);
    expect(when('DTSTART;TZID=America/New_York:20270715T090000')).toEqual(['2027-07-15', '22:00', []]);
  });
  it('서머타임이 바뀌는 때의 몇 시간 앞뒤도 맞다', () => {
    // 뉴욕은 2027-03-14 02:00에 UTC-4가 되고 2027-11-07 02:00에 UTC-5로 돌아간다.
    const newYork = (local: string) => when(`DTSTART;TZID=America/New_York:${local}00`).slice(0, 2);
    expect(newYork('20270314T0130')).toEqual(['2027-03-14', '15:30']);
    expect(newYork('20270314T0330')).toEqual(['2027-03-14', '16:30']);
    expect(newYork('20271107T0030')).toEqual(['2027-11-07', '13:30']);
    expect(newYork('20271107T0230')).toEqual(['2027-11-07', '16:30']);
  });
  it('모르는 시간대나 시간대 없는 시각은 적힌 대로 읽고 확인한다', () => {
    for (const start of ['DTSTART;TZID=Nowhere/City:20270420T130000', 'DTSTART:20270420T130000']) {
      const [date, time, checks] = when(start);
      expect([date, time]).toEqual(['2027-04-20', '13:00']);
      expect(checks).toHaveLength(1);
    }
  });
  it('날짜만 있으면 시각이 없다', () => {
    expect(when('DTSTART;VALUE=DATE:20270420')).toEqual(['2027-04-20', null, []]);
  });
  it('DTSTART가 없으면 DUE, DTEND 순으로 쓴다', () => {
    const file = calendar(
      vevent('UID:1', 'SUMMARY:과제 a', 'DTEND;VALUE=DATE:20270422', 'DUE;VALUE=DATE:20270421'),
      vevent('UID:2', 'SUMMARY:과제 b', 'DTEND;VALUE=DATE:20270422'),
    );
    expect(events(file).map(({ date }) => date)).toEqual(['2027-04-21', '2027-04-22']);
  });
});

describe('글', () => {
  it('접힌 줄을 잇고 이스케이프를 푼다. CRLF, LF, BOM 모두 된다', () => {
    const file = calendar(
      vevent('UID:1', 'SUMMARY:자료구조 중간\r\n 고사\\, 1\\;2\\\\3\\n끝', 'DTSTART;VALUE=DATE:20270420', 'LOCATION:정보관\r\n\t101호'),
    );
    for (const text of [file, `\uFEFF${file.replaceAll('\r\n', '\n')}`]) {
      expect(first(text)).toMatchObject({ title: '자료구조 중간고사, 1;2\\3 끝', place: '정보관101호' });
    }
  });
  it('한글 글자 중간에서 접힌 파일도 되살린다', () => {
    const bytes = new TextEncoder().encode(one('과제 가'));
    const at = bytes.indexOf(new TextEncoder().encode('가')[0]!, 0) + 1;
    const split = new Uint8Array([...bytes.slice(0, at), 13, 10, 32, ...bytes.slice(at)]);
    expect(decodeIcs(split.buffer)).toContain('SUMMARY:과제 가\r\n');
  });
  it('알림(VALARM) 안의 글은 읽지 않는다', () => {
    const file = calendar(
      vevent('UID:1', 'BEGIN:VALARM', 'SUMMARY:알림', 'DTSTART;VALUE=DATE:20200101', 'END:VALARM', 'SUMMARY:과제', 'DTSTART;VALUE=DATE:20270420'),
    );
    expect(first(file)).toMatchObject({ title: '과제', date: '2027-04-20' });
  });
  it('제목 끝의 [과목]은 과목으로 옮긴다', () => {
    expect(first(one('과제 2 [자료구조]'))).toMatchObject({ title: '과제 2', course: '자료구조' });
    expect(first(one('과제 2'))).toMatchObject({ title: '과제 2', course: '' });
    expect(first(one('[특강]'))).toMatchObject({ title: '[특강]', course: '' });
  });
  it('칸 한도보다 긴 글은 자르고 확인한다', () => {
    const found = first(one(`과제 ${'가'.repeat(200)}`));
    expect(found.title).toHaveLength(100);
    expect(found.checks).toHaveLength(1);
  });
});

describe('종류', () => {
  it.each(['중간시험', '기말고사', '퀴즈 1', 'Quiz 1', 'midterm', 'Final Exam'])('%s → 시험', (title) => {
    expect(first(one(title))).toMatchObject({ kind: 'exam', checks: [] });
  });
  it.each(['과제 1', '보고서 제출', '레포트', '리포트', 'Homework 2', 'assignment'])('%s → 과제', (title) => {
    expect(first(one(title))).toMatchObject({ kind: 'assignment', checks: [] });
  });
  it.each([
    ['시험 대비 과제', MSG.bothKinds],
    ['특강 안내', MSG.noKind],
    ['finally done', MSG.noKind],
  ])('%s → 과제로 두고 확인', (title, message) => {
    expect(first(one(title))).toMatchObject({ kind: 'assignment', checks: [message] });
  });
  it('UID가 event-assignment면 과제다', () => {
    const lms = (title: string) =>
      first(calendar(vevent('UID:event-assignment-7', `SUMMARY:${title}`, 'DTSTART:20270420T060000Z')));
    expect(lms('3주차 읽기')).toMatchObject({ kind: 'assignment', checks: [], uid: 'event-assignment-7' });
    expect(lms('중간고사 대체')).toMatchObject({ kind: 'assignment', checks: [MSG.bothKinds] });
  });
});

describe('빼거나 확인할 일정', () => {
  it('반복 일정은 첫 날짜만 채우고 확인한다', () => {
    const found = first(one('과제', 'DTSTART;VALUE=DATE:20270420', 'RRULE:FREQ=WEEKLY;COUNT=5'));
    expect(found.date).toBe('2027-04-20');
    expect(found.checks).toHaveLength(1);
  });
  it('취소됐거나 날짜가 없는 일정은 제목만 알린다', () => {
    const file = parseIcs(
      calendar(
        vevent('UID:1', 'SUMMARY:취소된 시험', 'STATUS:CANCELLED', 'DTSTART;VALUE=DATE:20270420'),
        vevent('UID:2', 'SUMMARY:날짜 없는 과제'),
        vevent('UID:3', 'SUMMARY:없는 날짜', 'DTSTART;VALUE=DATE:20270230'),
        vevent('UID:4', 'SUMMARY:과제', 'DTSTART;VALUE=DATE:20270420'),
      ),
    );
    expect(file).toMatchObject({ ok: true, skipped: ['취소된 시험', '날짜 없는 과제', '없는 날짜'] });
    expect(file.ok && file.events.map(({ title }) => title)).toEqual(['과제']);
  });
  it('같은 UID는 RECURRENCE-ID가 없는 마지막 것을 쓴다', () => {
    const at = (title: string, day: number, ...more: string[]) =>
      vevent('UID:same', `SUMMARY:${title}`, `DTSTART;VALUE=DATE:202704${day}`, ...more);
    const file = calendar(at('처음', 10), at('나중', 11), at('한 회만', 12, 'RECURRENCE-ID;VALUE=DATE:20270412'));
    expect(events(file).map(({ title }) => title)).toEqual(['나중']);
  });
  it('UID가 없으면 빈 글이고 서로 합치지 않는다', () => {
    const file = calendar(vevent('SUMMARY:과제', 'DTSTART;VALUE=DATE:20270420'), vevent('SUMMARY:과제', 'DTSTART;VALUE=DATE:20270421'));
    expect(events(file).map(({ uid, checks }) => [uid, checks])).toEqual([['', []], ['', []]]);
  });
  it('VTODO는 마감(DUE)을 쓰고, 없으면 시작을 쓴다', () => {
    const todo = (...lines: string[]) => first(calendar(['BEGIN:VTODO', 'UID:t', 'SUMMARY:과제', ...lines, 'END:VTODO']));
    expect(todo('DTSTART;VALUE=DATE:20270401', 'DUE;VALUE=DATE:20270421')).toMatchObject({ date: '2027-04-21', checks: [] });
    expect(todo('DTSTART;VALUE=DATE:20270401')).toMatchObject({ date: '2027-04-01', checks: [] });
  });
});

describe('끝이 따로 있는 일정', () => {
  const checks = (...lines: string[]) => first(calendar(vevent('UID:1', ...lines))).checks;
  it('과제의 끝이 시작보다 뒤면 끝을 알리고 확인한다', () => {
    const [check, ...rest] = checks('SUMMARY:과제', 'DTSTART:20270419T000000Z', 'DTEND:20270421T145900Z');
    expect(check).toContain('끝나는 때가 4/21(수) 23:59로 따로 있어요.');
    expect(rest).toEqual([]);
    expect(checks('SUMMARY:과제', 'DTSTART:20270421T000000Z', 'DURATION:PT14H59M')).toEqual([check]);
  });
  it('시작과 끝이 같으면 확인하지 않는다', () => {
    expect(checks('SUMMARY:과제', 'DTSTART:20270421T145900Z', 'DTEND:20270421T145900Z')).toEqual([]);
  });
  it('하루 종일은 이틀부터 확인한다. 적힌 끝 날짜는 다음 날이다', () => {
    const days = (end: string) => checks('SUMMARY:과제', 'DTSTART;VALUE=DATE:20270420', `DTEND;VALUE=DATE:${end}`);
    expect(days('20270421')).toEqual([]);
    expect(days('20270423')).toEqual([expect.stringContaining('끝나는 때가 4/22(목)으로 따로 있어요.')]);
  });
  it('시험은 다른 날 끝날 때만 확인한다', () => {
    expect(checks('SUMMARY:시험', 'DTSTART:20270421T010000Z', 'DTEND:20270421T020000Z')).toEqual([]);
    expect(checks('SUMMARY:시험', 'DTSTART;VALUE=DATE:20270420', 'DTEND;VALUE=DATE:20270424')).toHaveLength(1);
  });
});

describe('언제까지 이어지는지', () => {
  const until = (...lines: string[]) => first(calendar(vevent('UID:1', 'SUMMARY:과제', ...lines))).until;
  const from = 'DTSTART;VALUE=DATE:20270401';
  it.each([
    ['하루짜리', [from], '2027-04-01'],
    ['여러 날', [from, 'DTEND;VALUE=DATE:20270411'], '2027-04-10'],
    ['끝나는 날이 적힌 반복', [from, 'RRULE:FREQ=WEEKLY;UNTIL=20270429T150000Z'], '2027-04-30'],
    ['횟수가 적힌 매주', [from, 'RRULE:FREQ=WEEKLY;COUNT=5;BYDAY=TH'], '2027-05-06'],
    ['격일 3번', [from, 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=3'], '2027-04-07'],
  ])('%s', (_name, lines, date) => {
    expect(until(...lines)).toBe(date);
  });
  it('끝을 알 수 없는 반복은 이어진다고 본다', () => {
    for (const rule of ['RRULE:FREQ=WEEKLY', 'RRULE:FREQ=MONTHLY;COUNT=2', 'RRULE:FREQ=DAILY;COUNT=2;BYDAY=MO', 'RDATE;VALUE=DATE:20270405']) {
      expect(until(from, rule) > '2100').toBe(true);
    }
  });
});

describe('이 앱에서 내보낸 파일', () => {
  const item = (over: Partial<Item> = {}): Item => ({
    id: 'i1', courseId: 'c1', done: false, sourceKey: null, kind: 'assignment', title: '과제 2 [보충], 끝', courseName: '운영체제 실습',
    dueDate: '2027-04-20', dueTime: '23:59', place: '', scope: '', submitMethod: '', ...over,
  });
  const back = (over: Partial<Item>, courses = ['운영체제', '운영체제 실습']) => {
    const file = parseIcs(toIcs([item(over)], 0), courses);
    if (!file.ok) throw new Error(file.message);
    return file.events[0]!;
  };
  it.each<[string, Partial<Item>]>([
    ['23:59 과제', {}],
    ['00:10 과제', { dueTime: '00:10' }],
    ['하루 종일 과제', { dueTime: null }],
    ['시험', { kind: 'exam', title: '과제 발표', dueTime: '15:00', place: '101호' }],
    ['밤 시험', { kind: 'exam', dueTime: '23:30' }],
    ['하루 종일 시험', { kind: 'exam', dueTime: null }],
  ])('%s를 다시 읽으면 그대로다', (_name, over) => {
    const { kind, title, courseName, dueDate, dueTime, place } = item(over);
    expect(back(over)).toMatchObject({ kind, title, course: courseName, date: dueDate, time: dueTime, place, checks: [] });
  });
  it('모르는 과목이면 과목을 비우고 글을 제목에 둔다', () => {
    expect(back({ title: '과제 2' }, ['운영'])).toMatchObject({ course: '', title: '운영체제 실습 과제 2', kind: 'assignment' });
  });
  it('시간대가 없는 시각처럼 다른 확인은 그대로 한다', () => {
    const text = calendar(vevent('UID:x@academic-management', 'SUMMARY:[과제] 가 나', 'DTSTART:20270420T100000', 'DTEND:20270420T103000'));
    expect(first(text)).toMatchObject({ time: '10:30', checks: [ICS_MSG.floating] });
  });
});

describe('읽을 수 없는 파일', () => {
  const whole = one('과제');
  it.each([
    ['빈 글', ''],
    ['HTML', '<!doctype html><title>로그인</title>'],
    ['잘린 파일', whole.slice(0, whole.indexOf('END:VEVENT'))],
    ['닫히지 않은 일정', calendar(['BEGIN:VEVENT', 'SUMMARY:과제'])],
    ['일정 없는 달력', calendar()],
    ['취소된 일정뿐', one('과제', 'DTSTART;VALUE=DATE:20270420', 'STATUS:CANCELLED')],
    ['2MB 초과', whole + ' '.repeat(2 * 1024 * 1024)],
    ['일정 2001개', calendar(...Array.from({ length: 2001 }, () => vevent('SUMMARY:과제', 'DTSTART;VALUE=DATE:20270420')))],
  ])('%s', (_name, text) => {
    expect(parseIcs(text)).toEqual({ ok: false, message: expect.stringMatching(/요\./) });
  });
});
