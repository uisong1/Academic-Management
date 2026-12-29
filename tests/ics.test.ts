import { describe, expect, it } from 'vitest';
import { toIcs } from '../shared/ics';
import type { Item } from '../shared/types';
import { isRealDate, validateItem } from '../shared/validate';

const item = (over: Partial<Item> = {}): Item => ({
  id: 'i1', courseId: 'c1', done: false, sourceKey: null, kind: 'exam', title: '중간고사', courseName: '자료구조',
  dueDate: '2027-04-20', dueTime: '15:00', place: '', scope: '', submitMethod: '', ...over,
});
const NOW = Date.parse('2027-03-01T01:02:03Z');
const lines = (over: Partial<Item> = {}) => toIcs([item(over)], NOW).replace(/\r\n /g, '').split('\r\n');

describe('toIcs', () => {
  it('시험은 한국 시각을 UTC로 바꾼 1시간이다', () => {
    expect(lines()).toEqual([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//academic-management//schedule//KO', 'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT', 'UID:i1@academic-management', 'DTSTAMP:20270301T010203Z',
      'DTSTART:20270420T060000Z', 'DTEND:20270420T070000Z', 'SUMMARY:[시험] 자료구조 중간고사',
      'END:VEVENT', 'END:VCALENDAR', '',
    ]);
  });

  it('09시 전은 전날 UTC다', () => {
    expect(lines({ dueTime: '08:00' })).toContain('DTSTART:20270419T230000Z');
  });

  it('과제는 마감 시각에 끝나는 30분이다', () => {
    const out = lines({ kind: 'assignment' });
    expect(out).toContain('DTSTART:20270420T053000Z');
    expect(out).toContain('DTEND:20270420T060000Z');
    expect(out).toContain('SUMMARY:[과제] 자료구조 중간고사');
  });

  it('시각이 없으면 하루 종일이다', () => {
    const out = lines({ dueTime: null });
    expect(out).toContain('DTSTART;VALUE=DATE:20270420');
    expect(out).toContain('DTEND;VALUE=DATE:20270421');
    expect(lines({ dueTime: null, dueDate: '2027-12-31' })).toContain('DTEND;VALUE=DATE:20280101');
  });

  it('쉼표, 세미콜론, 역슬래시, 줄바꿈을 이스케이프한다', () => {
    const out = lines({ title: 'a,b;c\\d', place: '1,2', scope: '1장\r\n2장\r3장', submitMethod: '메일\n제출' });
    expect(out).toContain('SUMMARY:[시험] 자료구조 a\\,b\\;c\\\\d');
    expect(out).toContain('LOCATION:1\\,2');
    expect(out).toContain('DESCRIPTION:범위: 1장\\n2장\\n3장\\n제출 방법: 메일\\n제출');
  });

  it('탭을 뺀 제어 문자는 지우고, 유니코드 줄 구분은 줄바꿈으로 바꾼다', () => {
    const controls = Array.from({ length: 32 }, (_, code) => String.fromCharCode(code))
      .filter((char) => !'\t\n\r'.includes(char))
      .join('');
    const out = lines({ title: `a${controls}\x7Fb\tc`, scope: '1\u00852\u20283\u20294' });
    expect(out).toContain('SUMMARY:[시험] 자료구조 ab\tc');
    expect(out).toContain('DESCRIPTION:범위: 1\\n2\\n3\\n4');
  });

  it('모든 줄이 75바이트 이하이고 펴면 원래 글이 된다', () => {
    const scope = '가나다라마바사아자차카타파하'.repeat(20) + '😀'.repeat(30) + 'abc';
    for (const pad of ['', 'a', 'ab']) {
      const text = toIcs([item({ scope: pad + scope })], NOW);
      expect(text).not.toMatch(/[^\r]\n/);
      for (const line of text.split('\r\n')) {
        expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
        // 글자 중간에서 자르면 짝 없는 서로게이트가 남는다.
        expect(line).not.toMatch(/\p{Surrogate}/u);
      }
      expect(text.replace(/\r\n /g, '')).toContain(`DESCRIPTION:범위: ${pad}${scope}\r\n`);
    }
  });

  it('구독 파일에만 서울 시간대를 넣어, 일정이 없어도 구성 요소가 하나 있다', () => {
    const zone = [
      'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE',
    ].join('\r\n');
    expect(toIcs([], NOW, { subscription: true })).toContain(`\r\n${zone}\r\nEND:VCALENDAR\r\n`);
    expect(toIcs([item()], NOW, { subscription: true })).toContain(zone);
    expect(toIcs([], NOW)).not.toContain('VTIMEZONE');
  });

  it('접는 자리는 길이와 글자 종류에 상관없이 75바이트 규칙 그대로다', () => {
    // 글자마다 바이트를 세는 기준 구현
    const reference = (line: string) => {
      let out = '';
      let size = 0;
      for (const char of line) {
        const bytes = Buffer.byteLength(char);
        if (size + bytes > 75) {
          out += '\r\n ';
          size = 1;
        }
        out += char;
        size += bytes;
      }
      return out;
    };
    const head = 'LOCATION:';
    for (const unit of ['a', 'é', '가', '😀', 'ab가', '\t']) {
      for (let length = 1; length <= 160; length++) {
        const place = unit.repeat(length);
        expect(toIcs([item({ place })], NOW)).toContain(`\r\n${reference(head + place)}\r\nEND:VEVENT`);
      }
    }
  });

  it('완료한 과제는 뺀다', () => {
    expect(toIcs([item({ kind: 'assignment', done: true })], NOW)).not.toContain('VEVENT');
  });
});

describe('검사 함수', () => {
  it('실제 있는 날만 날짜다', () => {
    expect(['2028-02-29', '2027-12-31'].every(isRealDate)).toBe(true);
    expect(['2027-02-29', '2027-04-31', '2027-13-01', '2027-00-10', '27-01-01', ''].some(isRealDate)).toBe(false);
  });

  it('객체가 아니면 거절한다', () => {
    for (const value of [null, 1, 'x', []]) expect(validateItem(value).ok).toBe(false);
  });
});
