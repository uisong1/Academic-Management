// 모두 직접 지은 예시다. 실제 공지, 실제 인물과 관계없다.
// expected는 사람이 글을 읽고 정한 값이다. 구현에 맞춰 바꾸지 않는다.
export interface Expected {
  kind: 'exam' | 'assignment';
  date: string | null;
  time: string | null;
  needsCheck: boolean;
  place?: string;
  scope?: string;
}
export interface Notice {
  name: string;
  today: string;
  text: string;
  expected: Expected[];
  /** 요일을 일부러 틀리게 적은 예시 */
  wrongWeekday?: true;
}

const T = '2026-10-13'; // 화요일
const exam = (date: string | null, time: string | null, needsCheck = false, rest: Partial<Expected> = {}): Expected => ({
  kind: 'exam', date, time, needsCheck, ...rest,
});
const work = (date: string | null, time: string | null, needsCheck = false, rest: Partial<Expected> = {}): Expected => ({
  kind: 'assignment', date, time, needsCheck, ...rest,
});

export const notices: Notice[] = [
  // ── 또렷한 글: 확인 필요가 나오면 안 된다 ──
  { name: '한 줄 시험', today: T, text: '자료구조 중간고사 10월 20일(화) 오후 3시', expected: [exam('2026-10-20', '15:00')] },
  { name: '빗금 날짜와 24시간제', today: T, text: '운영체제 퀴즈 10/20 15:00', expected: [exam('2026-10-20', '15:00')] },
  { name: '점 날짜 과제', today: T, text: '과제 2 제출 마감: 2026.10.20 23:59', expected: [work('2026-10-20', '23:59')] },
  { name: '줄표 날짜 과제', today: T, text: '선형대수 숙제 3 - 2026-10-20 18시까지', expected: [work('2026-10-20', '18:00')] },
  { name: '시각 없는 과제', today: T, text: '글쓰기 레포트는 10월 23일(금)까지 제출하세요.', expected: [work('2026-10-23', null)] },
  { name: '오후 3시 30분', today: T, text: '통계학 시험은 10월 22일 목요일 오후 3시 30분에 봅니다.', expected: [exam('2026-10-22', '15:30')] },
  { name: '오후 3시 반', today: T, text: '10/22(목) 오후 3시 반 통계학 퀴즈', expected: [exam('2026-10-22', '15:30')] },
  { name: '아침 9시', today: T, text: '미적분학 중간고사: 10/21(수) 9시, 1~4장', expected: [exam('2026-10-21', '09:00', false, { scope: '1~4장' })] },
  { name: '시험 시간 범위와 시험 길이', today: T, text: '중간고사 10/20(화) 15:00~16:15 (75분간)', expected: [exam('2026-10-20', '15:00')] },
  {
    name: '항목으로 나뉜 시험 공지', today: T,
    text: '[공지] 자료구조 중간고사 안내\n\n일시: 2026년 10월 20일(화) 오후 3시\n장소: 정보과학관 101호\n범위: 1~5장\n준비물: 학생증, 검정 볼펜',
    expected: [exam('2026-10-20', '15:00', false, { place: '정보과학관 101호', scope: '1~5장' })],
  },
  {
    name: '날짜와 시간이 다른 줄', today: T,
    text: '데이터베이스 중간고사\n날짜: 10월 22일(목)\n시간: 13:30\n강의실: 진리관 204호\n범위: 관계 모델부터 정규화까지',
    expected: [exam('2026-10-22', '13:30', false, { place: '진리관 204호', scope: '관계 모델부터 정규화까지' })],
  },
  {
    name: '제목 다음 줄에 날짜', today: T,
    text: '운영체제 과제 2\n10월 27일(화) 23:59까지\n스마트캠퍼스에 업로드',
    expected: [work('2026-10-27', '23:59')],
  },
  {
    name: '제출 기간은 끝나는 날', today: T,
    text: '과제 1 제출 기간: 10/20~10/24', expected: [work('2026-10-24', null)],
  },
  {
    name: 'LMS 제출 기간과 시각', today: T,
    text: '컴퓨터네트워크 과제 3\n제출 기간: 2026.10.14 09:00 ~ 2026.10.21 23:59\n배점: 10점\n제출 방식: 파일 업로드',
    expected: [work('2026-10-21', '23:59')],
  },
  { name: '연말에 붙인 이듬해 날짜', today: '2026-12-28', text: '계절학기 기말고사 1/5 13:00', expected: [exam('2027-01-05', '13:00')] },
  {
    name: '강의계획서 줄', today: T,
    text: '10/20(화) 중간고사 (1~7장)\n11/10(화) 과제 3 제출\n12/15(화) 기말고사 (8~14장)',
    expected: [exam('2026-10-20', null), work('2026-11-10', null), exam('2026-12-15', null)],
  },
  {
    name: '여러 과목 표', today: T,
    text: '과목\t시험일\t시간\t장소\n자료구조\t10/20(화)\t15:00\t정보관 101호\n운영체제\t10/22(목)\t10:30\t진리관 305호\n선형대수\t10/23(금)\t13:30\t수학관 B102호',
    expected: [
      exam('2026-10-20', '15:00', false, { place: '정보관 101호' }),
      exam('2026-10-22', '10:30', false, { place: '진리관 305호' }),
      exam('2026-10-23', '13:30', false, { place: '수학관 B102호' }),
    ],
  },
  {
    name: '여러 과목 목록', today: T,
    text: '■ 중간고사 일정\n- 자료구조: 10/20(화) 15:00\n- 운영체제: 10/22(목) 10:30\n- 통계학: 10/23(금) 09:00',
    expected: [exam('2026-10-20', '15:00'), exam('2026-10-22', '10:30'), exam('2026-10-23', '09:00')],
  },
  {
    name: '공손한 긴 문장', today: T,
    text: '안녕하세요, 자료구조 조교입니다. 중간고사는 10월 20일(화) 오후 3시에 정보과학관 101호에서 진행합니다. 범위는 1장부터 5장까지입니다. 학생증을 꼭 지참해 주세요.',
    expected: [exam('2026-10-20', '15:00', false, { place: '정보과학관 101호', scope: '1장부터 5장까지' })],
  },
  {
    name: '한 문단에 시험과 과제', today: T,
    text: '중간고사는 10월 20일(화) 오후 3시에 봅니다. 과제 3은 10월 27일(화) 23:59까지 LMS로 제출하세요.',
    expected: [exam('2026-10-20', '15:00'), work('2026-10-27', '23:59')],
  },
  {
    name: '쉼표로 나열한 일정', today: T,
    text: '퀴즈 1 10/16, 퀴즈 2 10/30, 과제 1 제출 11/6',
    expected: [exam('2026-10-16', null), exam('2026-10-30', null), work('2026-11-06', null)],
  },
  {
    name: '작성일이 붙은 LMS 공지', today: T,
    text: '과제 4 안내\n작성자: 조교 | 작성일: 2026.10.12 14:22 | 조회 35\n\n마감: 10월 26일(월) 오후 6시\n제출처: LMS 과제함',
    expected: [work('2026-10-26', '18:00')],
  },
  {
    name: '빈 줄로 나뉜 두 일정', today: T,
    text: '1. 과제 2\n마감: 10/21(수) 18:00\n제출: 이메일\n\n2. 중간고사\n일시: 10/28(수) 16:30\n장소: 미래관 201호\n범위: 1~6주차',
    expected: [work('2026-10-21', '18:00'), exam('2026-10-28', '16:30', false, { place: '미래관 201호', scope: '1~6주차' })],
  },
  {
    name: '문의 전화와 상담 시간', today: T,
    text: '실험 보고서 제출 마감은 10/29(목) 17:00입니다.\n문의: 02-1234-5678, 010-1234-5678 (평일 10:00~16:00)',
    expected: [work('2026-10-29', '17:00')],
  },
  {
    name: '카카오톡 내보내기', today: T,
    text: '--------------- 2026년 10월 12일 월요일 ---------------\n[과대] [오후 3:24] 자료구조 퀴즈 10/19(월) 13:30입니다\n[부과대] [오후 3:25] 감사합니다!',
    expected: [exam('2026-10-19', '13:30')],
  },
  { name: '밤 11시 59분', today: T, text: '과제 5 마감 10/30(금) 밤 11시 59분', expected: [work('2026-10-30', '23:59')] },
  { name: '오후 12시 30분', today: T, text: '10월 21일(수) 오후 12시 30분 영어 시험', expected: [exam('2026-10-21', '12:30')] },
  { name: '전각 기호', today: T, text: '중간고사：１０／２０（화）　１５：００～１６：１５', expected: [exam('2026-10-20', '15:00')] },

  // ── 확인이 꼭 필요한 글 ──
  { name: '다음 주 수요일', today: T, text: '다음 주 수요일까지 과제 제출', expected: [work('2026-10-21', null, true)] },
  { name: '이번 주 금요일', today: T, text: '이번 주 금요일 오후 2시에 퀴즈 봅니다', expected: [exam('2026-10-16', '14:00', true)] },
  { name: '내일', today: T, text: '내일 오전 10시 영어 퀴즈 잊지 마세요', expected: [exam('2026-10-14', '10:00', true)] },
  { name: '일요일에 읽은 다음 주 월요일', today: '2026-10-18', text: '다음 주 월요일 14:00 중간고사', expected: [exam('2026-10-19', '14:00', true)] },
  { name: '시험 기간', today: T, text: '중간고사 기간: 10/20~10/24', expected: [exam('2026-10-20', null, true)] },
  { name: '자정까지', today: T, text: '과제 2는 10월 20일(화) 자정까지 제출', expected: [work('2026-10-20', null, true)] },
  { name: '24:00', today: T, text: '레포트 마감 10/20 24:00', expected: [work('2026-10-20', null, true)] },
  { name: '00:00까지', today: T, text: '과제 제출 10/21 00:00까지', expected: [work('2026-10-21', null, true)] },
  { name: '밤 12시', today: T, text: '10/20 밤 12시까지 숙제 제출하세요', expected: [work('2026-10-20', null, true)] },
  { name: '오전 오후 없는 3시', today: T, text: '자료구조 시험 10/20(화) 3시', expected: [exam('2026-10-20', '15:00', true)] },
  { name: '오전 오후 없는 6:00', today: T, text: '과제 마감 10/20(화) 6:00', expected: [work('2026-10-20', '18:00', true)] },
  { name: '요일이 다름', today: T, wrongWeekday: true, text: '중간고사 10월 20일(수) 오후 3시', expected: [exam('2026-10-20', '15:00', true)] },
  { name: '없는 날짜', today: '2027-02-01', text: '2월 30일 오후 2시 시험', expected: [exam(null, '14:00', true)] },
  { name: '없는 날짜 4/31', today: '2027-04-05', text: '과제 제출 4/31까지', expected: [work(null, null, true)] },
  { name: '이미 지난 날짜', today: T, text: '10/5 중간고사 15:00', expected: [exam('2027-10-05', '15:00', true)] },
  { name: '적힌 연도가 과거', today: T, text: '기말고사 2025.12.15 15:00', expected: [exam('2025-12-15', '15:00', true)] },
  { name: '너무 먼 날짜', today: T, text: '기말고사 6/15 10:00', expected: [exam('2027-06-15', '10:00', true)] },
  { name: '날짜 변경', today: T, text: '시험이 10/20에서 10/27로 변경되었습니다', expected: [exam('2026-10-27', null, true)] },
  {
    name: '변경 전과 후', today: T,
    text: '[변경 공지] 운영체제 중간고사\n변경 전: 10/20(화) 15:00\n변경 후: 10/27(화) 16:30',
    expected: [exam('2026-10-27', '16:30', true)],
  },
  { name: '연장된 과제', today: T, text: '과제 3 마감을 10월 27일(화) 23:59로 연장합니다. (기존 10월 20일)', expected: [work('2026-10-27', '23:59', true)] },
  { name: '시험 대체 과제', today: T, text: '중간고사 대체 과제: 10월 23일(금) 18:00까지 제출', expected: [work('2026-10-23', '18:00', true)] },

  // ── 날짜가 아니거나 일정이 아닌 글 ──
  { name: '날짜 없음', today: T, text: '과제는 LMS로 제출하고, 시험 범위는 2~5장입니다. 3학점 과목입니다.', expected: [] },
  { name: '진도 비율', today: T, text: '강의는 3/4 정도 진행했습니다. 과제 잘 준비해 주세요.', expected: [] },
  { name: '점수 비율', today: T, text: '퀴즈 1 점수는 13/40, 퀴즈 2 점수는 8/10점입니다.', expected: [] },
  { name: '전화번호만', today: T, text: '과제 문의는 010-1020-1123 또는 02-820-1020으로 주세요.', expected: [] },
  {
    name: '성적 발표일이 섞임', today: T,
    text: '중간고사: 10/20(화) 15:00\n성적 발표: 10/30(금)', expected: [exam('2026-10-20', '15:00')],
  },

  // ── 일부러 어렵게 지은 자연스러운 글 ──
  {
    name: '단톡방 말투', today: T,
    text: '얘들아 자구 시험 담주 화욜 아니고 10/22(목)이래!! 시간은 그대로 3시ㅋㅋ', expected: [exam('2026-10-22', '15:00', true)],
  },
  { name: '확신 없는 말', today: T, text: '운체 퀴즈 10/21 맞나? 아마 11시였던 것 같은데', expected: [exam('2026-10-21', '11:00', true)] },
  {
    name: '휴강과 과제가 섞임', today: T,
    text: '10/20(화)은 휴강입니다. 대신 과제 2를 10/22(목) 18:00까지 제출해 주세요. 보강은 10/30(금)에 합니다.',
    expected: [work('2026-10-22', '18:00', true)],
  },
  {
    name: '공통 시각이 아래에 있음', today: T,
    text: '중간고사 일정\n자료구조 10/20(화)\n운영체제 10/22(목)\n\n두 과목 모두 오후 6시에 시작합니다.',
    expected: [exam('2026-10-20', '18:00', true), exam('2026-10-22', '18:00', true)],
  },
  { name: '이틀 나눠 보는 시험', today: T, text: '실기 시험은 10월 20일(화)과 22일(목) 오후 2시에 나눠서 봅니다.', expected: [exam('2026-10-20', '14:00', true), exam('2026-10-22', '14:00', true)] },
  {
    name: '과제 공개일과 마감일', today: T,
    text: '과제 3 공개: 10/14(수)\n과제 3 마감: 10/28(수) 23:59', expected: [work('2026-10-28', '23:59')],
  },
  { name: '온라인 퀴즈 마감', today: T, text: '온라인 퀴즈 2\n마감: 10/25(일) 23:59', expected: [exam('2026-10-25', '23:59', true)] },
  { name: '입실 시각이 따로 있음', today: T, text: '중간고사 10/20(화) 15:00 시작, 14:50까지 입실', expected: [exam('2026-10-20', '15:00', true)] },
  {
    name: '입실 시각만 있음', today: T,
    text: '중간고사는 10/20(화)입니다.\n14시 50분까지 입실해 주세요.', expected: [exam('2026-10-20', null, true)],
  },
  {
    name: '주차표의 날짜 구간', today: T,
    text: '주차\t기간\t내용\t비고\n8주차\t10/19~10/23\t중간고사\t\n9주차\t10/26~10/30\t트리\t과제 3 제출',
    expected: [exam('2026-10-19', null, true), work('2026-10-30', null, true)],
  },
  { name: '교시로 적은 시각', today: T, text: '10월 21일(수) 3교시 한국사 시험', expected: [exam('2026-10-21', null, true)] },
  { name: '시험 대비 모임', today: T, text: '10/17(토) 14:00 중간고사 대비 스터디 모집합니다', expected: [] },
  { name: '전날까지', today: T, text: '보고서는 10/20 전날까지 제출하세요', expected: [work('2026-10-19', null, true)] },
  { name: '한 줄에 붙은 두 과목', today: T, text: '10/20 자료구조, 10/22 운영체제 중간고사 둘 다 15:00', expected: [exam('2026-10-20', '15:00', true), exam('2026-10-22', '15:00', true)] },
  { name: '영어 오후 표기', today: T, text: '영작문 시험 10/20(화) 9:00~10:15 PM', expected: [exam('2026-10-20', '21:00', true)] },
  { name: '날짜만 있는 요일', today: T, text: '금요일까지 레포트 제출 부탁드립니다', expected: [work('2026-10-16', null, true)] },
  { name: '월이 빠진 날짜', today: T, text: '20일 오후 3시에 중간고사 봅니다', expected: [exam('2026-10-20', '15:00', true)] },
  { name: '취소된 퀴즈', today: T, text: '10/20(화) 퀴즈는 취소되었습니다', expected: [exam('2026-10-20', null, true)] },
  {
    name: '지난해 공지를 붙임', today: T,
    text: '2025학년도 2학기 중간고사 안내\n10월 21일 오후 3시', expected: [exam('2025-10-21', '15:00', true)],
  },
  {
    name: '괄호 안 일정과 배점', today: '2027-03-08',
    text: '평가: 중간고사 30%(4/20 화 15:00), 기말고사 40%(6/15 화 15:00), 과제 20%, 출석 10%',
    expected: [exam('2027-04-20', '15:00'), exam('2027-06-15', '15:00')],
  },
  {
    name: '날짜가 먼저 오는 긴 메시지', today: '2027-04-12',
    text: '4월 19일 월요일 오전 10시 30분\n기초물리학 중간고사\n과학관 312호 / 1단원~4단원 / 계산기 지참',
    expected: [exam('2027-04-19', '10:30', false, { place: '과학관 312호' })],
  },
  {
    name: '초안과 최종본', today: '2027-04-12',
    text: '소논문 과제 일정\n1) 초안 제출: 4/26(월) 18:00, 이메일\n2) 최종본 제출: 5/10(월) 18:00, LMS',
    expected: [work('2027-04-26', '18:00'), work('2027-05-10', '18:00')],
  },

  // ── 구현 뒤에 새로 지어 돌려 본 글 가운데 잘못을 드러냈던 것 ──
  { name: '번호 쌍점 뒤의 날짜', today: T, text: '과제 1:10/20, 과제 2:10/27', expected: [work('2026-10-20', null), work('2026-10-27', null)] },
  {
    name: '공통 마감 시각이 마지막 줄', today: T,
    text: '과제 1: 10/20\n과제 2: 10/27\n과제 3: 11/10\n모든 과제는 해당일 23:59까지',
    expected: [work('2026-10-20', '23:59', true), work('2026-10-27', '23:59', true), work('2026-11-10', '23:59', true)],
  },
  {
    name: '같은 시각 두 과목', today: T, text: '10/20(화) 15:00 중간고사(운영체제)\n10/20(화) 15:00 중간고사(자료구조)',
    expected: [exam('2026-10-20', '15:00'), exam('2026-10-20', '15:00')],
  },
  { name: '날짜 뒤 물결표와 끝 시각', today: T, text: '시험 10/20 ~15시', expected: [exam('2026-10-20', '15:00', true)] },
  { name: '시각만 바뀐 시험', today: T, text: '시험시간 변경: 10/20(화) 15:00에서 16:00로', expected: [exam('2026-10-20', '16:00', true)] },
  { name: '화살표로 늦춘 마감', today: T, text: '과제 제출 마감이 10월 20일(화) 오후 6시 → 오후 9시', expected: [work('2026-10-20', '21:00', true)] },
  {
    name: '날짜가 제목보다 먼저 오는 목록', today: T, text: '10/20 화\n자료구조 중간고사\n10/22 목\n운영체제 중간고사\n10/23 금\n과제 3 마감',
    expected: [exam('2026-10-20', null, true), exam('2026-10-22', null, true), work('2026-10-23', null, true)],
  },
  {
    name: '여는 날과 마감일', today: T, text: '퀴즈 2\n이용 가능 10월 19일 09:00\n마감 10월 20일 23:59\n제한 시간 30분',
    expected: [exam('2026-10-20', '23:59', true)],
  },
  { name: '시험지 반환', today: T, text: '시험지 반환 10/27(화) 13:30', expected: [] },
  { name: '월을 생략한 둘째 날', today: T, text: '중간고사 10/20, 21', expected: [exam('2026-10-20', null, true), exam('2026-10-21', null, true)] },
  { name: '같은 시간이라고만 적음', today: T, text: '중간고사 10/20(화) 15:00\n기말고사 12/15(화) 같은 시간', expected: [exam('2026-10-20', '15:00'), exam('2026-12-15', '15:00', true)] },
  { name: '쌍점 없는 시각', today: T, text: '과제 10/20 2359까지', expected: [work('2026-10-20', '23:59', true)] },
  {
    name: '그림 문자로 꾸민 공지', today: T, text: '중간고사\n🗓 10월 20일 (화)\n⏰ 오후 3:00\n📍 정보관 101호',
    expected: [exam('2026-10-20', '15:00', false, { place: '정보관 101호' })],
  },
  {
    name: '긴 LMS 과제 공지', today: T,
    text: '제목: [데이터베이스] 2차 과제 안내\n작성자: 조교\n작성일: 2026-10-13 10:22:31\n조회수: 57\n\n2차 과제는 ER 다이어그램 작성입니다.\n제출기한: 2026-10-30(금) 23:59\n제출방법: e-class 과제함 업로드\n지각 제출 시 하루당 10% 감점합니다.\n문의: abc@example.com',
    expected: [work('2026-10-30', '23:59')],
  },
  {
    name: '과목별 중간과 기말', today: T,
    text: '자료구조\n중간고사 : 10.20(화) 13:30~14:45\n기말고사 : 12.8(화) 13:30~14:45\n\n운영체제\n중간고사 : 10.22(목) 15:00\n기말고사 : 12.10(목) 15:00',
    expected: [exam('2026-10-20', '13:30'), exam('2026-12-08', '13:30'), exam('2026-10-22', '15:00'), exam('2026-12-10', '15:00')],
  },
  { name: '11시 59분 마감', today: T, text: '과제 마감 10/20 11시 59분', expected: [work('2026-10-20', '23:59', true)] },
  { name: '지각 제출 문의', today: T, text: '과제 미제출자는 10/20(화) 18:00까지 연락 주세요', expected: [] },
  { name: '제출 횟수', today: '2026-12-28', text: '과제 1/3 제출했어요', expected: [] },
  {
    name: '날짜, 장소, 제목 순서', today: T, text: '10/20(화) 15:00\n정보관 101호\n자료구조 중간고사',
    expected: [exam('2026-10-20', '15:00', false, { place: '정보관 101호' })],
  },
  { name: '늦어도 다른 요일', today: T, text: '과제 제출은 월요일(10/19)까지, 늦어도 화요일', expected: [work('2026-10-19', null, true)] },
  { name: '일/월 순서로 적은 날짜', today: T, text: '시험 일정 : 20/10 15:00', expected: [exam(null, '15:00', true)] },
  { name: '더 준다는 소문', today: T, text: '과제 10/20(화) 23:59까지였는데 이틀 더 주신대요', expected: [work('2026-10-22', '23:59', true)] },
  { name: '과제가 아닌 마감', today: T, text: '도서 반납 마감 10/20(화)', expected: [] },
  { name: '양식 받는 기간', today: T, text: '보고서 양식 다운로드: 10/20(화)까지', expected: [] },
  { name: '월요일과 교시가 이어짐', today: T, text: '영어회화 퀴즈 10/19 월 1교시', expected: [exam('2026-10-19', null, true)] },
];
