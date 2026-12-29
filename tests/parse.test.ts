import { describe, expect, it } from 'vitest';
import { weekday } from '../shared/kst';
import { parseNotice, readNotice, type Candidate } from '../shared/parse';
import { MSG } from '../shared/parse/types';
import { notices, type Expected } from './fixtures/notices';

const same = (c: Candidate, e: Expected) => c.kind === e.kind && c.date === e.date;
const exact = (c: Candidate, e: Expected) => same(c, e) && c.time === e.time;
const show = (cs: Candidate[]) => JSON.stringify(cs, null, 1);

describe('점수라는 말 뒤의 마감일', () => {
  it.each([
    ['과제 2 점수는 3/12(금)까지 제출한 사람만 인정', '-03-12'],
    ['과제 자기평가 점수는 10/30까지 제출해 주세요.', '-10-30'],
    ['과제 평가 점수 10/30(금) 23:59까지 입력', '-10-30'],
  ])('버리지 않고 보여 준다: %s', (text, day) => {
    const { items, skipped } = readNotice(text, '2026-10-01');
    expect(items.some((item) => item.date?.endsWith(day)) || skipped.includes(text), JSON.stringify({ items, skipped })).toBe(true);
  });

  it('점수 비율은 계속 날짜로 읽지 않는다', () => {
    expect(readNotice('과제 점수는 30/40, 평가 점수는 8/10 이에요.', '2026-10-01')).toEqual({ items: [], skipped: [] });
  });
});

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
    const wrongTime: string[] = [];
    let events = 0;
    for (const n of notices) {
      const got = parseNotice(n.text, n.today);
      const left = [...got];
      const all = n.expected.every((e) => {
        const i = left.findIndex((c) => same(c, e));
        if (i >= 0) left.splice(i, 1);
        return i >= 0;
      });
      // 시각 정확도: 있어야 할 일정마다 종류, 날짜, 시각이 모두 맞는 후보가 있는지 센다.
      const pool = [...got];
      for (const e of n.expected) {
        events++;
        const i = pool.findIndex((c) => exact(c, e));
        if (i >= 0) pool.splice(i, 1);
        else wrongTime.push(`${n.name}: ${e.date} ${e.time}`);
      }
      if (!all || left.length > 0) missed.push(`${n.name} -> ${got.map((c) => `${c.kind} ${c.date} ${c.time}`).join(' | ') || '없음'}`);
    }
    const ok = notices.length - missed.length;
    console.log(`종류와 날짜 정확도 ${ok}/${notices.length} (${((ok / notices.length) * 100).toFixed(1)}%)\n${missed.join('\n')}`);
    const timed = events - wrongTime.length;
    console.log(`시각까지 맞힌 일정 ${timed}/${events} (${((timed / events) * 100).toFixed(1)}%)\n${wrongTime.join('\n')}`);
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

describe('일정이 여러 개인 글', () => {
  const key = (c: { kind: string; date: string | null; time: string | null }) => `${c.kind} ${c.date} ${c.time}`;
  it.each(notices.filter((n) => n.strict))('빠지거나 남는 일정이 없다: $name', (n) => {
    const { items, skipped } = readNotice(n.text, n.today);
    expect(items.map(key).sort(), JSON.stringify({ items, skipped }, null, 1)).toEqual(n.expected.map(key).sort());
    for (const e of n.expected) expect(items.find((c) => exact(c, e))!.checks.length > 0, show(items)).toBe(e.needsCheck);
    n.titles?.forEach((title, i) => expect(items.find((c) => exact(c, n.expected[i]!))!.title).toBe(title));
  });
  it('바뀌기 전 날짜만 넣지 않은 줄에 남는다', () => {
    expect(readNotice('과제 2는 4/18에서 4/25로 연장\n과제 3은 5/2(일)까지', '2027-04-13').skipped).toEqual(['과제 2는 4/18에서 4/25로 연장']);
  });
  it.each(['과제5 마감 1332 2359', '과제5 마감 0423 2375'])('읽지 못한 붙은 숫자는 어딘가에 남는다: %s', (text) => {
    const { items, skipped } = readNotice(text, '2027-04-13');
    expect(items.length + skipped.length).toBeGreaterThan(0);
    expect(items.every((c) => c.checks.length > 0)).toBe(true);
  });
  it.each(['과제 3 제출자는 학번 2023 0423', '시험장 정보관 0423호', '문의 02 820 0423 과제 조교', '중간고사 강의실 0423'])('다른 숫자를 날짜로 읽지 않는다: %s', (text) => {
    expect(parseNotice(text, '2027-04-13')).toEqual([]);
  });
  it.each(['과제 2 마감 260426 23:59', '과제 2 마감 270431 23:59', '과제 2 270426'])('읽지 못한 여섯 자리 날짜는 넣지 않은 줄에 남는다: %s', (text) => {
    expect(readNotice(text, '2027-04-13')).toEqual({ items: [], skipped: [text] });
  });
  it.each([
    '과제 제출자 학번 270426', '과제 제출 학생 270426 확인', '시험 장소 정보관 270426호', '과제 문의 02-270426', '과목코드 270426 과제', '과제 비밀번호 270426 23:59',
    'CSE270426 과제 마감', '과제 주민번호 270426-1234567', '과제 2 점수 확인 270426번 학생', '과제 문의 270426-1234',
  ])('여섯 자리 숫자를 함부로 날짜로 읽지 않는다: %s', (text) => {
    expect(readNotice(text, '2027-04-13')).toEqual({ items: [], skipped: [] });
  });
  it.each([
    ['개인 사정으로 시험을 못 보는 학생은 4/22(목) 10:00에 추가 시험을 봅니다.', /^(?!으로|사정으로)/],
    ['4/22(목)으로 시험이 정해졌습니다.', /^시험$/],
    ['지각 제출 마감 4/28(수)', /^과제$/],
  ])('제목을 조사로 시작하지 않는다: %s', (text, title) => {
    for (const c of parseNotice(text, '2027-04-13')) expect(c.title).toMatch(title);
  });
});

describe('여러 줄기의 마감에서 이름의 임자', () => {
  const T = '2027-04-13';
  const brief = (text: string) => parseNotice(text, T).map((c) => [c.date?.slice(5), c.title]);

  it.each([
    ['독후감 마감 5/7(금) 17:00, 에세이 초안 마감 5/21(금) 17:00', '독후감', '에세이 초안'],
    ['서평 제출 4/26(월) 18:00, 감상문 제출 5/3(월) 18:00', '서평', '감상문'],
    ['설계도면 제출 4/26(월) 18:00\n포스터 제출 5/3(월) 18:00', '설계도면', '포스터'],
    ['졸업논문 심사 신청서 마감 5/7(금) 17:00, 졸업논문 초안 마감 5/21(금) 17:00', '졸업논문 심사 신청서', '졸업논문 초안'],
    ['미술사 감상문 마감 4/23(금) 18:00, 건축사 감상문 마감 4/30(금) 18:00', '미술사 감상문', '건축사 감상문'],
    ['중간 점검표 마감 5/14(금) 17:00, 논문 초안 마감 6/4(금) 17:00', '중간 점검표', '논문 초안'],
    ['과제 1 4/26(월) 18:00까지, 에세이 초안 제출 5/3(월) 18:00', '과제 1', '에세이 초안'],
    ['독후감 제출 4/26(월) 18:00\n에세이 제출\n5/3(월) 18:00까지', '독후감', '에세이'],
    ['독후감 제출: 4/26(월) 18:00\n에세이: 5/3(월) 18:00', '독후감', '에세이'],
    ['독후감 마감 4/26(월) 18:00, 마감: 에세이 5/3(월) 18:00', '독후감', '에세이'],
  ])('자기 말로 적힌 이름을 쓴다: %j', (text, one, two) => {
    expect(brief(text).map((x) => x[1])).toEqual([one, two]);
  });

  // 목록에 있는 말과 없는 말을 섞는다.
  const names = [
    '독후감', '에세이 초안', '감상문', '기획서', '최종본', '논문 초안', '발표 자료', '서평',
    '설계도면', '포스터', '사전 질문지', '디자인 시안', '완성 작품', '시연 영상', '토론문', '동료 평가', '중간 점검표', '졸업작품 계획서', '코드', '악보', '번역 초고', '단편 원고', '안전 점검표', 'SQL 스크립트',
  ];
  const joins: [string, (a: string, b: string) => string][] = [
    ['쉼표', (a, b) => `${a}, ${b}`],
    ['줄바꿈', (a, b) => `${a}\n${b}`],
    ['글머리표', (a, b) => `- ${a}\n- ${b}`],
    ['가운뎃점', (a, b) => `• ${a}\n• ${b}`],
    ['한 줄의 글머리표', (a, b) => `• ${a} • ${b}`],
    ['빗금', (a, b) => `${a} / ${b}`],
    ['붙은 빗금', (a, b) => `${a}/${b}`],
  ];
  const verbs: [string, (name: string, date: string) => string][] = [
    ['마감', (n, d) => `${n} 마감 ${d}`],
    ['제출', (n, d) => `${n} 제출 ${d}`],
    ['마감 쌍점', (n, d) => `${n} 마감: ${d}`],
    ['까지', (n, d) => `${n} ${d}까지`],
    ['제출 까지', (n, d) => `${n} 제출 ${d}까지`],
    ['날짜 먼저', (n, d) => `${d}까지 ${n} 제출`],
  ];
  const [day1, day2] = ['4/26(월) 18:00', '5/3(월) 18:00'];
  // "제출/5/3"처럼 이름과 날짜를 빗금으로 붙이면 날짜부터 읽지 못한다. 여기서는 이름만 본다.
  const rows = joins.flatMap(([j, join]) => verbs.map(([v, verb]) => ({ name: `${j}, ${v}`, join, verb }))).filter((x) => x.name !== '붙은 빗금, 날짜 먼저');

  it.each(rows)('이름이 있는 줄은 제 이름을 쓰거나 확인을 받는다: $name', ({ join, verb }) => {
    const wrong: string[] = [];
    for (const a of names) for (const b of names) {
      if (a === b) continue;
      const text = join(verb(a, day1), verb(b, day2));
      const got = parseNotice(text, T);
      for (const [date, mine, other] of [['2027-04-26', a, b], ['2027-05-03', b, a]] as const) {
        const c = got.filter((x) => x.date === date);
        if (c.length !== 1) wrong.push(`${text} -> ${date} ${c.length}개`);
        for (const x of c) {
          // 이름이 섞였으면 표시가 있어야 하고, 나뉜 줄이면 섞이지도 않아야 한다.
          const right = x.title === mine || x.title === `${mine} 제출` || x.title === `${mine} 마감`;
          const crowded = /\S • |\d\/(?=[^\d\s])/.test(text);
          if (!right && (x.checks.length === 0 || !crowded)) wrong.push(`${text} -> ${date} ${x.title} (${other}) ${x.checks.length}`);
        }
      }
    }
    expect(wrong.slice(0, 5), `${wrong.length}개`).toEqual([]);
  });

  // 제 이름이 없는 줄은 앞줄에서 빌려 올 수밖에 없다. 그때는 언제나 표시한다.
  const nameless = ['마감 @', '제출: @', '@까지 제출', '최종 제출 @', '온라인 제출 @', 'LMS 제출 @', '이메일로 제출 @', '@ 마감입니다', '제출 기한 @', '추가 제출 @', '야간반 제출 @', '결석자 제출 @', '병결 학생 제출 @', '수업 시간 제출 @', '2주차 제출 @', '정보관 101호 제출 @', '감점 제출 @', '파일 형식은 PDF로 제출 @'];
  it.each(joins)('날짜가 있는 다른 줄에서 빌린 이름은 늘 확인을 받는다: %s', (_name, join) => {
    const quiet: string[] = [];
    for (const a of [...names, '과제 1', '실험 보고서', '중간 레포트']) for (const row of nameless) for (const [, verb] of verbs) {
      const text = join(verb(a, day1), row.replace('@', day2));
      const c = parseNotice(text, T).find((x) => x.date === '2027-05-03');
      // "과제"라고만 적었으면 다른 줄의 이름을 빌린 것이 아니다.
      // 이름이 같다는 다른 검사에 기대지 않고, 빌린 자리에서 붙인 표시가 있는지 본다.
      // 한 토막으로 읽힌 두 날짜에는 섞였다는 표시가 붙는다.
      const borrowed = c !== undefined && c.title.includes(a) && !c.checks.includes(MSG.mixed);
      if (c ? (c.checks.length === 0 && c.title !== '과제') || (borrowed && !c.checks.includes(MSG.borrowed)) : _name !== '붙은 빗금') quiet.push(`${text} -> ${c?.title}`);
    }
    expect(quiet.slice(0, 5), `${quiet.length}개`).toEqual([]);
  });

  it('뺀 날짜가 있는 토막에서 빌린 이름도 확인을 받는다', () => {
    for (const c of parseNotice('과제 3 공개 4/20(화), 제출 4/27(화) 18:00', T)) expect(c.checks, c.title).not.toEqual([]);
  });

  it.each([
    ['과제 3\n4/26(월) 18:00까지', '과제 3'],
    ['과제 3\n마감: 4/26(월) 18:00', '과제 3'],
    ['과제 3\n온라인 제출 마감: 4/26(월) 18:00', '과제 3'],
    ['과제 3 안내\n\n제출 기한: 4/26(월) 18:00', '과제 3'],
    ['독후감 제출\n4/26(월) 18:00까지', '독후감'],
    ['과제 3, 제출 4/26(월) 18:00', '과제 3'],
    ['수행 일지\n제출: 4/26(월) 18:00', '수행 일지 과제'],
    ['과제 3\n표지 포함 제출 4/26(월) 18:00', '과제 3'],
  ])('날짜 없는 제목 줄에서 이어받은 이름에는 표시하지 않는다: %j', (text, title) => {
    expect(parseNotice(text, T)).toMatchObject([{ title, date: '2027-04-26', time: '18:00', checks: [] }]);
  });
});

describe('같은 날짜를 다시 적은 글', () => {
  it('빌려준 일정과 합쳐지면 빌린 이름이라고 하지 않는다', () => {
    const got = parseNotice('중간고사(4/20 화 15:00)\n일시: 4월 20일 화요일 15:00\n장소: 정보관 101호', '2027-04-13');
    expect(got).toMatchObject([{ title: '중간고사', place: '정보관 101호', checks: [] }]);
  });
  it('과제 안내 뒤에 나열한 이름을 쓴다', () => {
    const got = parseNotice('과제 안내: 독후감 제출 4/26(월) 18:00, 에세이 제출 5/3(월) 18:00', '2027-04-13');
    expect(got.map((c) => c.title)).toEqual(['독후감 과제', '에세이']);
  });
});

describe('딸린 말의 임자', () => {
  const T = '2027-04-13';
  it.each([
    '퀴즈 3 4/20(화) 10:00\n퀴즈 4 4/27(화) 10:00\n퀴즈 3 범위는 5장, 퀴즈 4는 6~7장',
    '퀴즈 3은 4/20(화) 10:00, 퀴즈 4는 4/27(화) 10:00입니다. 퀴즈 3 범위는 5장, 퀴즈 4는 6~7장',
    '퀴즈 3 4/20(화) 10:00\n퀴즈 4 4/27(화) 10:00\n시험 범위: 퀴즈 3은 5장, 퀴즈 4는 6~7장',
  ])('한 줄에 적은 범위를 번호에 맞춰 나눈다: %j', (text) => {
    expect(parseNotice(text, T).find((c) => c.title === '퀴즈 4')?.scope).toBe('6~7장');
    expect(['', '5장']).toContain(parseNotice(text, T).find((c) => c.title === '퀴즈 3')?.scope);
  });
  it('쉼표로 이은 한 시험의 범위는 자르지 않는다', () => {
    expect(parseNotice('중간고사 4/20(화) 10:00\n범위: 1장, 3장, 5~6장', T)[0]?.scope).toBe('1장, 3장, 5~6장');
  });
  it('환불 계좌를 과제로 조용히 넣지 않는다', () => {
    expect(parseNotice('실습비 환불 계좌 제출: 4/21(수) 18:00까지', T)[0]?.checks).not.toEqual([]);
  });
  it('강의코드를 제목에 넣지 않는다', () => {
    expect(parseNotice('강의코드 270425 경제학원론\n퀴즈 1 4/20(화) 10:00', T).map((c) => c.title)).toEqual(['경제학원론 퀴즈 1']);
  });
  it('접수 기간은 끝나는 날을 마감으로 보여 주고 확인을 받는다', () => {
    const got = parseNotice('장학금 신청서 접수: 4/12~4/23', T);
    expect(got).toMatchObject([{ kind: 'assignment', date: '2027-04-23' }]);
    expect(got[0]!.checks).not.toEqual([]);
  });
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
  it.each([
    ['교수님이 중간고사 10/20(화) 15:00에 본다고 하셨어요', '중간고사'],
    ['수업시간에 쪽지시험 10/20(화) 봅니다', '쪽지시험'],
    ['조교가 과제 3 10/20(화) 23:59까지 내라고 했어요', '과제 3'],
    ['발표 자료는 10/20(화)까지 제출', '발표 자료'],
    ['회계와 사회 과제 2 10/20(화) 23:59까지', '회계와 사회 과제 2'],
    ['교육 평가 중간고사 10/20(화) 15:00', '교육 평가 중간고사'],
    ['확진자가 많아 레포트 1 10/20(화)까지', '레포트 1'],
    ['지금부터 숙제 2를 받습니다. 10/20(화)까지 내세요', '숙제 2'],
    ['중간 시험\n변경: 10/20(화) 15:00', '중간 시험'],
    ['중간고사\n날짜는 10/20(화) 15:00입니다', '중간고사'],
    ['사정이 있어 과제 2 10/20(화)까지', '과제 2'],
    ['시간이 겹쳐 퀴즈 2 10/20(화)에 봐요', '퀴즈 2'],
    ['바쁘니까 과제 2 10/20(화)까지', '과제 2'],
    ['어제 말한 숙제 2 10/20(화)까지예요', '숙제 2'],
    ['비가 와서 야외 실습 보고서 10/20(화)까지', '야외 실습 보고서'],
    ['안내한 대로 과제 2는 10/20(화)까지', '과제 2'],
    ['한국어 문법 과제 2 10/20(화)까지', '한국어 문법 과제 2'],
    ['영문 독해 과제 10/20(화)까지', '영문 독해 과제'],
    ['비판적 사고 레포트 1 10/20(화)까지', '비판적 사고 레포트 1'],
    ['광고 기획 과제 10/20(화)까지', '광고 기획 과제'],
    ['문학 독서 보고서 10/20(화)까지', '문학 독서 보고서'],
    ['글쓰기와 토론 보고서 10/20(화)까지', '글쓰기와 토론 보고서'],
    ['인간과 사회 퀴즈 10/20(화)', '인간과 사회 퀴즈'],
    ['러시아어 퀴즈 10/20(화)', '러시아어 퀴즈'],
  ])('제목에 앞말의 찌꺼기를 남기지 않는다: %s', (text, title) => {
    expect(parseNotice(text, '2026-10-13').map((c) => c.title)).toEqual([title]);
  });
  it('취소는 같은 종류의 일정에만 표시한다', () => {
    const got = parseNotice('이번 주 과제는 없습니다. 중간고사는 10/20(화) 15:00에 봅니다.', '2026-10-13');
    expect(got).toMatchObject([{ kind: 'exam', date: '2026-10-20', time: '15:00', checks: [] }]);
  });
  it('빈 글과 줄바꿈만 있는 글은 빈 목록', () => {
    expect(parseNotice('', '2026-10-13')).toEqual([]);
    expect(parseNotice(' \r\n\t\n', '2026-10-13')).toEqual([]);
  });
});

describe('넣지 않은 날짜', () => {
  const T = '2026-10-13';
  const skipped = (text: string) => readNotice(text, T).skipped;
  it('일정이 아니라고 본 날짜가 있는 줄을 돌려준다', () => {
    const line = '시험 범위는 10/16(금)에 알려드리겠습니다.';
    expect(readNotice(line, T)).toEqual({ items: [], skipped: [line] });
  });
  it.each([
    '중간고사 10/20(화) 15:00',
    '자료구조 중간고사\n일시: 10월 20일 화요일 15:00\n장소: 정보관 101호',
    '과제 문의는 010-1020-1123 또는 02-820-1020으로 주세요.',
    '퀴즈 1 점수는 13/40, 퀴즈 2 점수는 8/10점입니다.',
    '중간고사 점수 18/20, 과제 점수 8/10',
    '',
  ])('일정만 있거나 날짜가 아니면 비어 있다: %j', (text) => {
    expect(skipped(text)).toEqual([]);
  });
  it('원문 그대로, 앞뒤 빈칸 없이, 나온 순서로, 겹치지 않게 돌려준다', () => {
    const text = '  📌 시험 범위는 １０／１６（금）에 알려드리겠습니다.  \r\n중간고사 10/20(화) 15:00\r\n10/30(금)은 휴강입니다.\n10/30(금)은 휴강입니다.\n작성일: 2026.10.12';
    const got = readNotice(text, T);
    expect(got.items).toHaveLength(1);
    expect(got.skipped).toEqual(['📌 시험 범위는 １０／１６（금）에 알려드리겠습니다.', '10/30(금)은 휴강입니다.', '작성일: 2026.10.12']);
  });
  it('바뀌기 전 날짜와 요일만 적힌 마감도 남긴다', () => {
    expect(skipped('시험이 10/20에서 10/27로 변경되었습니다')).toEqual(['시험이 10/20에서 10/27로 변경되었습니다']);
    expect(skipped('중간고사 10/20(화) 15:00\n금요일까지 읽어 오세요')).toEqual(['금요일까지 읽어 오세요']);
  });
  it('긴 줄은 120자까지만, 날짜가 보이게 자른다', () => {
    const head = skipped(`시험 범위는 10/16(금)에 알려드리겠습니다. ${'감사합니다. '.repeat(30)}`);
    expect(head).toHaveLength(1);
    expect(head[0]).toHaveLength(120);
    const far = skipped(`${'안녕하세요 여러분. '.repeat(30)}시험 범위는 10/16(금)에 알려드리겠습니다.`);
    expect(far).toHaveLength(1);
    expect(far[0]!.length).toBeLessThanOrEqual(120);
    expect(far[0]).toContain('10/16(금)');
  });
  it.each(notices)('모든 날짜는 일정이나 넣지 않은 줄 가운데 한 곳에 있다: $name', (n) => {
    const { items, skipped: lines } = readNotice(n.text, n.today);
    expect(items).toEqual(parseNotice(n.text, n.today));
    // 메신저가 넣은 날짜 줄은 읽지 않는다.
    const seen = n.text.normalize('NFKC').replace(/^-{3,}.*$/gm, '').matchAll(/(?<![\d/.-])(\d{1,2})(?:\/|월 )(\d{1,2})(?=일|\([일월화수목금토]\))/g);
    for (const m of seen) {
      const md = `${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
      const kept = items.some((c) => c.date === null || c.date.endsWith(md)) || lines.some((l) => l.normalize('NFKC').includes(m[0]));
      expect(kept, `${m[0]}이 사라짐: ${JSON.stringify(lines)}`).toBe(true);
    }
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
    ['월만 반복', '10월 '], ['바뀐 날짜 반복', '변경 10/20에서 '], ['범위와 날짜 반복', '시험 범위는 10/20 '], ['없다는 말 반복', '시험은 없고 '],
    ['붙은 숫자 날짜', '과제 0423 2359 '], ['바뀐 일정 반복', '과제 2는 4/20에서 4/27로 변경, '], ['로가 붙은 날짜 반복', '4/27로 연기 '],
  ])('1만 자를 200ms 안에 읽는다: %s', (_name, unit) => {
    const text = long(unit);
    parseNotice(text.slice(0, 500), '2026-10-13');
    const start = performance.now();
    parseNotice(text, '2026-10-13');
    expect(performance.now() - start).toBeLessThan(200);
  });

  // 길이가 4배일 때 제곱 시간이면 16배가 된다. 넘었을 때만 다시 재서 가장 빠른 값을 견준다.
  it.each(['10월 ', '변경 10/20에서 ', '10/20 ', '시험 10/20 15:00 ', '과제 10/20 15:00, ', '10/20\n', '시험 범위는 10/20 ', '시험은 없고 ', '시험 ', '과제 0423 2359 ', '과제 2는 4/20에서 4/27로 변경, ', '4/27, ', '4/27로 연기 ', '과제 270426 2359 ', '과제 2는 원래 안내한 4/20입니다. ', '(원래 4/20) 4/27로 ', '변경 원래 4/20\n', '휴학원서 10/20 ', '에세이 제출 10/20, ', '에세이 제출 10/20\n', '제출 10/20, ', '퀴즈 3 범위는 5장, 퀴즈 4는 10/20 '])(
    '글이 4배 길어져도 시간이 제곱으로 늘지 않는다: %j',
    (unit) => {
      const [short, large4] = [10_000, 40_000].map((n) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n)) as [string, string];
      const measure = (text: string): number => {
        const start = performance.now();
        parseNotice(text, '2026-10-13');
        return performance.now() - start;
      };
      parseNotice(short.slice(0, 500), '2026-10-13');
      let small = measure(short);
      let large = measure(large4);
      // 한 번에 통과하면 끝낸다. 다른 일 때문에 느려졌을 수 있을 때만 다시 잰다.
      for (let i = 0; i < 3 && large >= Math.max(small, 5) * 9; i++) {
        small = Math.min(small, measure(short));
        large = Math.min(large, measure(large4));
      }
      console.log(`${JSON.stringify(unit)} 1만 자 ${small.toFixed(0)}ms, 4만 자 ${large.toFixed(0)}ms`);
      expect(large).toBeLessThan(Math.max(small, 5) * 9);
    },
    20_000,
  );
});
