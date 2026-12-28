import { describe, expect, it } from 'vitest';
import { weekday } from '../shared/kst';
import { parseNotice, type Candidate } from '../shared/parse';
import { notices, type Expected } from './fixtures/notices';

const same = (c: Candidate, e: Expected) => c.kind === e.kind && c.date === e.date;
const exact = (c: Candidate, e: Expected) => same(c, e) && c.time === e.time;
const show = (cs: Candidate[]) => JSON.stringify(cs, null, 1);

describe('예시 공지', () => {
  it('45개 이상이고 적힌 요일이 달력과 맞는다', () => {
    expect(notices.length).toBeGreaterThanOrEqual(45);
    expect(new Set(notices.map((n) => n.name)).size).toBe(notices.length);
    for (const n of notices.filter((x) => !x.wrongWeekday)) {
      const re = /(\d{1,2})(?:월 ?|\/|\. ?)(\d{1,2})일?(?:\(([일월화수목금토])\)| ([일월화수목금토])(?:요일| ))/g;
      for (const m of n.text.matchAll(re)) {
        const md = `${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
        const year = Number(n.today.slice(0, 4));
        const days = [year, year + 1].map((y) => '일월화수목금토'[weekday(`${y}-${md}`)]);
        expect(days[md < n.today.slice(5) && Number(m[1]) < 3 ? 1 : 0], `${n.name}: ${m[0]}`).toBe(m[3] ?? m[4]);
      }
    }
  });

  it('종류와 날짜를 90% 이상 맞힌다', () => {
    const missed: string[] = [];
    for (const n of notices) {
      const got = parseNotice(n.text, n.today);
      const left = [...got];
      const all = n.expected.every((e) => {
        const i = left.findIndex((c) => same(c, e));
        if (i >= 0) left.splice(i, 1);
        return i >= 0;
      });
      if (!all || left.length > 0) missed.push(`${n.name} -> ${got.map((c) => `${c.kind} ${c.date} ${c.time}`).join(' | ') || '없음'}`);
    }
    const ok = notices.length - missed.length;
    console.log(`종류와 날짜 정확도 ${ok}/${notices.length} (${((ok / notices.length) * 100).toFixed(1)}%)\n${missed.join('\n')}`);
    expect(ok / notices.length).toBeGreaterThanOrEqual(0.9);
  });

  it.each(notices)('틀린 값을 조용히 내지 않는다: $name', (n) => {
    const got = parseNotice(n.text, n.today);
    const left = [...n.expected];
    for (const c of got.filter((x) => x.checks.length === 0)) {
      const i = left.findIndex((e) => exact(c, e));
      expect(i, `확인 필요 없이 틀림: ${show([c])}`).toBeGreaterThanOrEqual(0);
      expect(left[i]!.needsCheck, `확인이 필요한데 표시 없음: ${show([c])}`).toBe(false);
      left.splice(i, 1);
    }
  });

  it.each(notices.filter((n) => n.expected.length > 0))('일정을 빠뜨리지 않는다: $name', (n) => {
    expect(parseNotice(n.text, n.today).length).toBeGreaterThanOrEqual(n.expected.length);
  });

  it.each(notices.filter((n) => n.expected.length > 0 && n.expected.every((e) => !e.needsCheck)))(
    '또렷한 글에는 확인 필요를 붙이지 않는다: $name',
    (n) => {
      const got = parseNotice(n.text, n.today);
      expect(got.length, show(got)).toBe(n.expected.length);
      for (const e of n.expected) {
        const c = got.find((x) => exact(x, e));
        expect(c, show(got)).toBeDefined();
        expect(c!.checks).toEqual([]);
        if (e.place !== undefined) expect(c!.place).toBe(e.place);
        if (e.scope !== undefined) expect(c!.scope).toBe(e.scope);
      }
    },
  );
});

describe('값의 모양', () => {
  it('제목, 장소, 범위, 제출 방법을 채운다', () => {
    const [e] = parseNotice('자료구조 중간고사\n일시: 10/20(화) 15:00\n장소: 정보관 101호\n범위: 1~5장', '2026-10-13');
    expect(e).toMatchObject({ title: '자료구조 중간고사', place: '정보관 101호', scope: '1~5장', submitMethod: '', checks: [] });
    const [a] = parseNotice('과제 2 10/20(화) 23:59\n제출 방법: LMS 업로드', '2026-10-13');
    expect(a).toMatchObject({ kind: 'assignment', title: '과제 2', submitMethod: 'LMS 업로드', checks: [] });
  });
  it('목록의 과목 이름과 시험 이름을 함께 제목으로 쓴다', () => {
    const got = parseNotice('중간고사 일정\n- 자료구조: 10/20(화) 15:00\n- 운영체제: 10/22(목) 10:30', '2026-10-13');
    expect(got.map((c) => c.title)).toEqual(['자료구조 중간고사', '운영체제 중간고사']);
  });
  it('빈 글과 줄바꿈만 있는 글은 빈 목록', () => {
    expect(parseNotice('', '2026-10-13')).toEqual([]);
    expect(parseNotice(' \r\n\t\n', '2026-10-13')).toEqual([]);
  });
});

describe('긴 글', () => {
  const long = (unit: string) => unit.repeat(Math.ceil(10_000 / unit.length)).slice(0, 10_000);
  it.each([
    ['보통 공지', '과제 2는 10/20(화) 15:00까지 LMS로 제출하세요.\n범위: 1~5장\n\n'],
    ['줄바꿈 없는 날짜', '10/20 '],
    ['단서와 날짜가 붙은 줄', '시험 10/20 15:00 '], ['단서만 있는 줄', '과제 제출 '], ['물결 날짜', '10/20~'], ['매주', '화요일 '], ['날과 쉼표', '10월 20일, 22일 '],
    ['날짜 목록', '과제 10/20 15:00, '],
    ['날짜가 줄마다', '10/20\n'],
    ['숫자', '1'], ['영문자', 'a'], ['한글', '가'], ['공백', ' '], ['공백과 숫자', '1 '],
    ['점 숫자', '1.'], ['빗금', '1/'], ['물결', '~'], ['괄호', '('], ['단서', '시험'], ['시각', '15:00 '], ['빈 줄', '\n'],
  ])('1만 자를 200ms 안에 읽는다: %s', (_name, unit) => {
    const text = long(unit);
    parseNotice(text.slice(0, 500), '2026-10-13');
    const start = performance.now();
    parseNotice(text, '2026-10-13');
    expect(performance.now() - start).toBeLessThan(200);
  });
});
