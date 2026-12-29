import { describe, expect, it } from 'vitest';
import { ICS_MSG, parseIcs } from '../shared/icsParse';
import { MSG, type Candidate } from '../shared/parse/types';
import {
  MAX_IMPORT_ITEMS, blankRow, countRows, editRow, openChecks, problemOf, rowState, saveError, toInputs, toRow, type ImportRow,
} from '../src/app/importRows';
import { calendar, vevent } from './fixtures/calendars';

const candidate = (extra: Partial<Candidate> = {}): Candidate => ({
  kind: 'exam',
  title: '중간고사',
  date: '2027-04-20',
  time: '15:00',
  place: '강의실 101',
  scope: '1~5장',
  submitMethod: '',
  checks: [],
  ...extra,
});
const row = (extra: Partial<Candidate> = {}, id = 'r1') => toRow(id, candidate(extra));
const confirm = (target: ImportRow): ImportRow => ({ ...target, confirmed: true });

describe('줄의 상태', () => {
  it('확인할 이유가 없고 칸이 다 차면 저장할 수 있다', () => {
    expect(rowState(row())).toBe('ready');
  });

  it('확인할 이유가 있으면 "이대로 맞아요" 전에는 저장할 수 없다', () => {
    const flagged = row({ checks: [MSG.dayOfWeek] });
    expect(rowState(flagged)).toBe('check');
    expect(rowState(confirm(flagged))).toBe('ready');
  });

  it('날짜를 고치면 날짜 이유가 풀리고, 되돌리면 다시 확인이 필요하다', () => {
    const fixed = editRow(row({ checks: [MSG.dayOfWeek] }), { dueDate: '2027-04-21' });
    expect(rowState(fixed)).toBe('ready');
    expect(rowState(editRow(fixed, { dueDate: '2027-04-20' }))).toBe('check');
  });

  it('시각을 고쳤다고 날짜 이유까지 풀리지는 않는다', () => {
    const both = row({ checks: [MSG.dayOfWeek, MSG.ampm] });
    const timed = editRow(both, { dueTime: '09:00' });
    expect(openChecks(timed)).toEqual([MSG.dayOfWeek]);
    expect(rowState(timed)).toBe('check');
    expect(rowState(editRow(timed, { dueDate: '2027-04-21' }))).toBe('ready');
  });

  it('날짜를 고쳤다고 시각이나 종류 이유가 풀리지는 않는다', () => {
    const dated = editRow(row({ checks: [MSG.midnight, MSG.noKind, MSG.past] }), { dueDate: '2027-05-01' });
    expect(openChecks(dated)).toEqual([MSG.midnight, MSG.noKind]);
    expect(openChecks(editRow(dated, { kind: 'assignment' }))).toEqual([MSG.midnight]);
  });

  it('제목만 고치면 아무 이유도 풀리지 않는다', () => {
    expect(rowState(editRow(row({ checks: [MSG.past] }), { title: '기말고사' }))).toBe('check');
  });

  it('날짜나 시각에 모두 걸린 이유는 하나만 고쳐서는 풀리지 않는다', () => {
    const left = editRow(row({ checks: [MSG.leftover] }), { dueDate: '2027-04-21' });
    expect(rowState(left)).toBe('check');
    expect(rowState(editRow(left, { dueTime: '16:00' }))).toBe('ready');
  });

  it('시간대와 따로 적힌 끝은 날짜와 시각을 모두 고쳐야 풀린다', () => {
    const file = parseIcs(calendar(vevent('SUMMARY:과제', 'DTSTART:20270420T000000Z', 'DTEND:20270421T000000Z')));
    const end = file.ok ? file.events[0]!.checks : [];
    expect(end).toHaveLength(1);
    for (const check of [ICS_MSG.floating, ICS_MSG.zone, ...end]) {
      const flagged = row({ checks: [check] });
      expect(rowState(editRow(flagged, { dueDate: '2027-04-21' }))).toBe('check');
      expect(rowState(editRow(flagged, { dueTime: '16:00' }))).toBe('check');
      expect(rowState(editRow(flagged, { dueDate: '2027-04-21', dueTime: '16:00' }))).toBe('ready');
    }
  });

  it('잘린 글은 무엇을 고쳐도 확인해야 풀린다', () => {
    const edited = editRow(row({ checks: [ICS_MSG.cut] }), { kind: 'assignment', dueDate: '2027-04-21', dueTime: '16:00', title: '중간' });
    expect(rowState(edited)).toBe('check');
    expect(rowState(confirm(edited))).toBe('ready');
  });

  it('날짜가 비면 확인했어도 저장할 수 없다', () => {
    const undated = confirm(row({ date: null, checks: [MSG.noDate] }));
    expect(rowState(undated)).toBe('blocked');
    expect(problemOf(undated)).toBe('날짜를 골라 주세요.');
    expect(rowState(confirm(editRow(row(), { dueDate: '' })))).toBe('blocked');
  });

  it('연도를 적다 만 날짜나 없는 날짜는 고친 것으로 치지 않는다', () => {
    const typing = editRow(row({ checks: [MSG.dayOfWeek] }), { dueDate: '0002-04-20' });
    expect(rowState(typing)).toBe('blocked');
    expect(openChecks(typing)).toEqual([MSG.dayOfWeek]);
  });

  it('제목이 비거나 너무 길면 저장할 수 없다', () => {
    expect(rowState(editRow(row(), { title: ' ' }))).toBe('blocked');
    expect(problemOf(editRow(row(), { title: '가'.repeat(101) }))).toContain('100자');
  });

  it('손으로 넣는 빈 줄은 종류, 제목, 날짜를 모두 정해야 한다', () => {
    let blank = blankRow('n1', '1월 11일은 휴강입니다.');
    expect(rowState(blank)).toBe('blocked');
    blank = editRow(blank, { title: '보강', dueDate: '2027-01-11' });
    expect(rowState(blank)).toBe('blocked');
    expect(rowState(editRow(blank, { kind: 'exam' }))).toBe('ready');
  });

  it('뺀 줄은 다른 상태보다 먼저다', () => {
    expect(rowState({ ...row({ date: null }), removed: true })).toBe('removed');
  });
});

describe('저장할 줄', () => {
  const rows = [
    row({}, 'a'),
    row({ checks: [MSG.past] }, 'b'),
    row({ date: null }, 'c'),
    { ...row({}, 'd'), removed: true },
    { ...editRow(row({ kind: 'assignment', title: '과제 2', place: '', scope: '', submitMethod: 'PDF' }, 'e'), { courseName: '운영체제' }) },
  ];

  it('저장할 줄과 남는 줄을 센다. 뺀 줄은 세지 않는다', () => {
    expect(countRows(rows)).toEqual({ ready: 2, check: 1, blocked: 1, removed: 1 });
  });

  it('저장할 수 있는 줄만 보내고, 과목은 위에 적은 것을 쓰되 줄에 적은 것이 먼저다', () => {
    expect(toInputs(rows, ' 자료구조 ')).toEqual([
      { kind: 'exam', title: '중간고사', courseName: '자료구조', dueDate: '2027-04-20', dueTime: '15:00', place: '강의실 101', scope: '1~5장', submitMethod: '' },
      { kind: 'assignment', title: '과제 2', courseName: '운영체제', dueDate: '2027-04-20', dueTime: '15:00', place: '', scope: '', submitMethod: 'PDF' },
    ]);
  });

  it('종류를 바꿔 보이지 않게 된 칸은 보내지 않지만, 읽어 온 칸은 보낸다', () => {
    const typed = editRow(editRow(row({ kind: 'assignment', place: '', scope: '' }), { kind: 'exam', place: '101호' }), { kind: 'assignment' });
    expect(toInputs([typed], '자료구조')[0]!.place).toBe('');
    expect(toInputs([editRow(row(), { kind: 'assignment' })], '자료구조')[0]!.place).toBe('강의실 101');
  });

  it('저장할 수 없는 까닭을 알려 준다', () => {
    expect(saveError(rows, '자료구조')).toBeNull();
    expect(saveError(rows, ' ')).toEqual({ field: 'course', message: '과목을 적어 주세요.' });
    // 저장할 줄마다 과목이 따로 있으면 위 칸은 비어도 된다.
    expect(saveError([rows[4]!], '')).toBeNull();
    expect(saveError([rows[1]!, rows[2]!], '자료구조')?.field).toBe('rows');
    const many = Array.from({ length: MAX_IMPORT_ITEMS + 1 }, (_, i) => row({}, `m${i}`));
    expect(saveError(many, '자료구조')?.message).toContain('50개');
    expect(saveError(many.slice(1), '자료구조')).toBeNull();
  });
});

describe('적다 만 시각', () => {
  const half = () => ({
    ...toRow('1', { kind: 'exam', title: '중간고사', date: '2026-10-20', time: null, place: '', scope: '', submitMethod: '', checks: [] }),
    timeIncomplete: true,
  });

  it('고치거나 비우기 전까지 저장되지 않는다', () => {
    expect(rowState(half())).toBe('blocked');
    expect(rowState({ ...half(), confirmed: true })).toBe('blocked');
    expect(problemOf(half())).toContain('시각을 끝까지');
    expect(toInputs([half()], '자료구조')).toEqual([]);
    expect(rowState(editRow(half(), { title: '중간' }))).toBe('blocked');
  });

  it('시각을 다시 적거나 비우면 풀린다', () => {
    expect(rowState(editRow(half(), { dueTime: '15:00' }))).toBe('ready');
    expect(rowState(editRow(half(), { dueTime: null }))).toBe('ready');
  });
});
