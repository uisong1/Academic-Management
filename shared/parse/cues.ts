import { type Cue, type DateToken, type Kind, lowerBound, type Unit } from './types';

// ── 단서 ──────────────────────────────────────────────────────────────

export const RE_CUE =
  /(중간고사|기말고사|쪽지\s?시험|시험(?!관|\s?삼아)|퀴즈|(?<!간)고사(?!장|실|하고|본부|성)|(?<![a-z])(?:quiz|midterm|exam)(?!ple))|(과제(?!전형)|숙제|레포트|리포트|보고서|(?<![a-z])(?:assignment|homework|hw(?=\s?#?\d)))|(제출|마감(?!재)|(?<![a-z])(?:due|deadline)(?![a-z]))/gi;

// 단서 바로 뒤에 와도 일정의 뜻이 바뀌지 않는 말. 이 밖의 낱말이 붙으면("시험 감독", "퀴즈 다시보기") 다른 일일 수 있다.
const PLAIN_NEXT =
  /^\s?#?\d{0,2}(?:차|번|회차?)?\s?(?:$|[^가-힣\s]|\s[^가-힣]|(?:은|는|이|가|을|를|도|의|에|로|만|와|과|및|까지|부터|날|일|때)(?=[^가-힣]|$)|(?:이|입|예|이에|이래|래|있|보|봅|봐|봄|본|치|칩|칠|하|합|해|했|됩|된|될|내|냅|시행|실시|진행|응시|시간|시각|시작|일시|일정|일자|날짜|기한|기간|범위|장소|제출|마감|안내|공지|알림|예정|관련|계획|최종|초안|대면|비대면|온라인|오프라인|시험|고사|중간|기말|퀴즈|과제|숙제|레포트|리포트|보고서|시\s|꼭|모두|총|전체|각|오전|오후|다음|이번|방식|방법|유의|주의|준비물|제목|주제|내용|자료|분량|결과물|문제(?=[은는])|대체|점수|배점|비율|반영|매주|첫|둘|월|화|수|목|금|토|저녁|밤))/;

/** "과제 스택 구현 10/20까지"처럼 과제로 할 일을 적은 말 */
const MAKING = /(?:구현|작성|풀이|요약|정리|조사|만들기|분석|설계|번역|읽기|쓰기|그리기|개발|계산)하?기?\s?[:,(]?\s?\u0001{3,40}[^\u0001]{0,3}\u0001*\s?까지/;

/** 종류를 정한 단서 뒤에 뜻을 바꿀 수 있는 낱말이 붙었는가 */
export function oddNext(text: string, kind: Kind): boolean {
  const cues = findCues(text).filter((c) => c.kind === kind);
  const main = cues.filter((c) => !c.generic);
  // "과제 스택 구현 10/20까지 제출"처럼 내는 일을 뜻하는 말이 따로 있으면 괜찮다. "까지"만으로는 알 수 없다.
  if (main.length < cues.length || (kind === 'assignment' && MAKING.test(text))) return false;
  return main.length > 0 && main.every((c) => {
    const next = text.slice(c.at + c.word.length, c.at + c.word.length + 24);
    return !PLAIN_NEXT.test(next) && !new RegExp(`^\\s?(?:${RE_PLACE.source})`).test(next);
  });
}

export function findCues(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const m of text.matchAll(RE_CUE)) {
    cues.push({ kind: m[1] ? 'exam' : 'assignment', word: m[0], at: m.index, generic: m[3] !== undefined });
  }
  return cues;
}

// 단서 목록에 없지만 종류를 짐작하게 하는 말. 늘 확인 필요와 함께 쓴다.
export const WEAK_EXAM = /중간|기말|테스트|셤|평가|응시/;
export const WEAK_WORK = /프로젝트|에세이|감상문|독후감|초안|최종본|제안서|소논문|발표\s?자료|업로드|까지/;

/** 과제로 내는 것이라고 볼 수 있는 이름씨. 이 밖의 것("공결 서류", "출석부")을 내라는 말은 확인을 받는다. */
const HANDED_WORK =
  /(?:프로젝트|에세이|감상문|독후감|소감문|서평|비평문|초안|최종본|수정본|완성본|제안서|계획서|기획서|명세서|설계서|논문|초록|발표|대본|자료|파일|결과물?|코드|소스|영상|풀이|답안지?|보고|포트폴리오|요약|노트|실습|작품|글|활동지|학습지|워크북|문제|ppt|pdf|산출물|조|팀|개인|모두|각자|학생|여러분|분|오늘|이번)$/i;
const NOT_THING = /(?:일정|날짜|일시|시간|시각|기간|기한|마감일?|제출일?|제출물|방법|방식|장소|형식|제목|이름|주|수업|때|것|거)$/;

/** 시험·과제라는 말 없이 "공결 서류는 … 제출"처럼 다른 것을 내라고 할 때 그 이름 */
export function foreignThing(rest: string): string {
  const name = namedThing(rest);
  return HANDED_WORK.test(name) ? '' : name;
}

/** 내라고 한 것의 이름. "기말 발표 자료는 … 제출" */
export function namedThing(rest: string): string {
  const m = /(?:^|[^가-힣a-z0-9])((?:[가-힣a-z0-9]{1,10}\s){0,2}[가-힣a-z0-9]{1,12}?)(?:은|는|을|를)(?=[\s\u0001,])/i.exec(rest.slice(0, 200));
  const name = m?.[1] ?? '';
  return name.length < 2 || NOT_THING.test(name) || findCues(name).length > 0 ? '' : name;
}

// 원서는 외국어로 된 책이기도 해서 "원서 읽기 과제"는 두고 "입학원서", "원서 제출"만 서류로 본다.
const FORM_END = '(?=[은는을를의]?(?:[\\s:,(\\u0001]|$)|제출|접수|마감)';
const READS = '(?![^\\n]{0,24}(?:읽|번역|요약|독해|독후|감상|정리|발제))';
/** 휴학원서처럼 학교에 내는 원서와 신청서. 어디에 있든 과제인지 확인을 받는다. */
const APPLICATION =
  `(?:휴학|복학|자퇴|퇴학|전과|편입|재입학|입학|졸업|입사|입시|응시|지원|수강|철회|공결|결석)\\s?(?:원서?|신[고청]서?|계)${FORM_END}|` +
  `(?<!영어\\s?|외국\\s?|전공\\s?)원서[는를]?\\s?(?:제출|접수|마감|교부|작성|기한|안내|\\u0001)${READS}|신[고청]서`;
/** 시험·과제라는 말이 없을 때만 과제인지 묻는 서류 */
export const PAPERWORK = new RegExp(
  `${APPLICATION}|서류|(?:청구|청원|탄원|확약|보증|승인|허가|협약|합의|의뢰|위임|지원|확인|증명|동의|서약|사유|추천|진단|이력|사직)서|각서|위임장|` +
    '(?:영수|접수|신분|학생|재학|수료|자격|등록|보험)증|(?:결석|공결)계|계좌|환불|환급|입금|등본|초본|통장|여권|증빙|학업\\s?계획서|자기\\s?소개서',
);

export const COURTESY =
  /\[[^\]\n]{0,20}(?:공지|안내|알림)[^\]\n]{0,10}\]|공지\s?사항|(?:안내|공지|알려)\s?(?:합니다|드립니다|드려요|드릴게요|해\s?드립니다|말씀)|(?:장소|강의실|고사장|범위)[은는이가:\s]{0,3}(?:추후|미정|나중에|별도)[^.,\n]{0,15}/g;

// 과제를 나눠 준 날, 성적 발표일처럼 시험도 마감도 아닌 날짜에 붙는 말
export const NOT_EVENT = new RegExp(
  [
    '(?:(?:중간고사|기말고사|중간|기말|시험|퀴즈|과제|레포트|리포트|보고서|숙제)\\s?\\d{0,2}\\s?)?(?:점수|성적|채점\\s?결과|결과)\\s?(?:발표|공개|확인|입력|열람|공지|조회|정정|이의\\s?신청)(?:일시|일)?',
    '(?:과제|레포트|리포트|보고서|숙제)\\s?\\d{0,2}\\s?(?:공개|배포|배부|출제|오픈)(?:일시|일)?',
    '(?:중간고사|기말고사|시험|퀴즈|고사)\\s?(?:대비|공부|준비)',
  ].join('|'),
  'g',
);
export const NOT_EVENT_WORDS = /휴강|보강|개강|종강|공휴일|한글날|추석|설날|축제|수강\s?(?:신청|정정|변경|철회)|등록금|개교\s?기념|작성일|등록일|게시일|공지일|수정일|조회\s?수?\s?:?\s?\d/;

// 날짜 단위에 있으면 시험·마감 날짜가 아닐 수 있는 말
export const SUSPICIOUS = new RegExp(
  [
    '성적|결과(?!물|\\s?(?:보고서|레포트|리포트))|이의\\s?신청|정정|보강|휴강|신청|접수|배부|배포|공개|오픈|채점|피드백|설명회|특강|상담|면담|대신|해설|질의\\s?응답|Q\\s?&\\s?A',
    '풀이(?!\\s?(?:과제|제출|를?\\s?제출))|스터디|대비|공부|준비(?!물)|모의|발표(?!\\s?(?:자료|문|대본|ppt))|설문|수강|납부|등록|모집|투표|열람|반환|돌려|다시\\s?보기|정답|복습|감독|근로|이용|(?:제출|응시|수강|열람|접속|확인|조회|참여|입장|변경|등록)\\s?가능|가능(?:한|하신|하면|할|여부|일|시간|기간|날)|\\u0001\\s*(?:에|에만|부터)?\\s*가능|완료|양식|서식|다운로드|보신|보셨|치른|치렀|미제출|문의(?!\\s?:)|연락\\s?(?:주|바)|점검|(?:제출|다)\\s?했|열림|열리|\\u0001\\s?(?:일|자|날)?\\s?(?:에|까지)?\\s?기준|기준일|주간|지난|저번|작년|출제|업로드\\s?(?:예정|됩|되|했)',
    APPLICATION,
    '서류|(?:지원|확인|증명|동의|서약|사유|추천|진단|청구|탄원|이력)서|장학|통장|(?:지각|추가)\\s?제출(?=\\s?(?:마감|기한|기간|[은는:\\u0001]))',
    '(?:시험|고사|퀴즈|과제|제출|마감)\\s?(?:직전|직후|전|후|뒤|이후|이전|끝)(?!\\S{0,10}고사)|(?:시험|고사)\\s?기간|에\\s?(?:본|봤|낸|냈|제출한|제출했|치른)|공지|안내|올릴|올립|올라',
  ].join('|'),
  'i',
);
// 날짜 단위에 시험·과제 단서가 없고 제목에서 종류를 가져올 때, 다른 행사일 수 있는 말
export const OTHER_EVENT =
  /수업|강의(?!실|동)|세미나|MT|엠티|행사|모임|회의|미팅|행진|총회|체육|대회|공연|소풍|여행|환영|파티|회식|워크숍|워크샵|오리엔테이션|OT(?![a-z])|견학|답사|면접|설명|실습|봉사|동아리|학생회|장학|졸업|축하|생일|약속|방학|개교|공휴일|예비군|투어|박람회|채용|수고|끝났|마쳤|잘\s?보|화이팅|파이팅|발표/;
export const UNSURE = /[?]|맞나|아마|것\s?같|거\s?같|같은데|같아|듯(?!이)|일걸|던데|인가|모르겠|확실|예상(?!\s?문제)|잠정|미정|추후|미확정|가안|tbd|tba|이라던|라고\s?들|(?:였|이었)(?:는데|던)|더\s?(?:주신|주셨|준대|드려|드립)/i;
export const UNSURE_DOC = /(?:일정|날짜|시간|시각|일시)[^.\n\d]{0,12}(?:미정|추후|별도|따로|잠정|미확정|변동|확정되지|조정\s?중)|잠정\s?일정|가안/;
export const CHANGED_DOC =
  /변경|연기(?!자|력)|연장|늘어나|늘어났|늘어납|늘어난|늘려|늘렸|늘린|늘립|정정|취소|옮겨|옮긴|옮겼|옮기|옮깁|옮길|옮김|미뤄|미뤘|미룬|미루|미룰|미룸|당깁|당길|당김|늦출|늦춤|당겨|당겼|앞당|바뀌|바뀐|바뀜|바뀝|바껴|바꿔|바꼈|바뀔|바꾸|바꿉|바꿨|바꿈|늦추|늦춥|늦춰|늦췄|밀립|밀리|미룹|밀렸|밀려|밀린|대체|(?<!기)말고|아니고|아니라|재공지|오타/;
export const CHANGED_LINE = /기존|원래|당초|오류|잘못|수정|조정|→|⇒|➡|->|=>/;
export const HARMLESS_CHANGE =
  /수강\s?(?:신청\s?)?(?:및\s?)?(?:변경|정정)|(?:변경|바뀔?|변동|늘어날)(?:될|\s)?\s?수\s?(?:도\s?)?있|변경\s?(?:시|불가|사항)|(?:변경|변동)[은이도]?\s?없|연장(?:은|이|도)?\s?(?:없|불가|하지|안(?!내)|계획)|대체\s?공휴일|성적\s?(?:이의\s?신청|정정)/g;
export const APPROX_AFTER = /^\s?(?:이전|이후|전|후|경|쯤|정도|즈음|무렵|이내|안팎|\(?예정\)?\s?\?)/;
export const ARRIVAL = /입실|도착|집합|모여|모이|퇴실|종료|끝나|끝납|출발|배부|공개|오픈/;
export const SHARED = /모두|둘\s?다|각각|전부|같은|동일|모든/;
export const OFFICE = /문의|상담|면담|오피스|office|운영\s?시간|전화|연락|이용\s?시간|평일/i;
export const LEFT_TIME =
  /(?:같은|동일한?)\s?(?:시간|시각)|(?:시간|시각)[은는도]?\s?(?:동일|같)|\d\s?교시|(?<![가-힣])(?:오전(?!반)|오후(?!반)|저녁|새벽|밤(?=[\s에까중\u0001]|$)|아침(?=[\s에까\u0001]|$))|(?<![가-힣])(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두)\s?시(?=[\s에까부반정.,)]|$)/;
export const LEFT_NUMBER = /\d\s?[./-]\s?\d|\d\s?:\s?[0-5]\d(?!\d|\s?(?:장|번|쪽|점|문))|\d\s?(?:월(?!\s?\u0001)|시(?!간|험))|\d{1,2}\s?일(?!간|\s?이내|차)/;
/** 날짜로 오해하지 않을 숫자: 학기, 쪽, 문제 번호 */
export const NOT_LEFTOVER = /20\d{2}-(?:\d\s?학기|[12](?![\d-]))|\d{1,3}(?:\.\d{1,2}|\/\d{1,3})\s?(?:점|만점|%|배|학점|이상|정도|이하|페이지|쪽|장|절)|(?:pp?\.?|문제|연습문제|교재)\s?\d{1,4}\s?[.~-]\s?\d{1,4}/gi;
export const DETAIL_LABEL = /^[\s\-*•·▶■□○●◦※\d.)]{0,8}(?:장소|강의실|고사장|시험장|범위|시험\s?범위|제출|제출\s?(?:처|방법|방식|장소|형식|양식)|준비물|시간|시각|배점|문의|비고|유의|유의\s?사항|주의|참고|대상|형식|분량|감독)\s?:/;
/** "1500", "2359"처럼 쌍점 없이 적은 시각 */
export const LEFT_CLOCK = /(?<!\d)(?!20[2-4]\d)(?:[01]\d|2[0-4])[0-5]\d(?!\d|\s?(?:원|명|자|번|호|단어|점|강의실|페이지|쪽))/;
// 장소와 시험 범위로 읽는 말
export const RE_PLACE =
  /(?:(?<![가-힣])[가-힣]{1,12}(?:관|동|홀|센터)\s?)(?:지하\s?)?[A-Z]?(?:\d{1,2}-\d{3}|\d{3,5}|\d{1,2}(?=\s?호))(?:-\d{1,4})?(?:\s?호)?(?:실|강의실)?|(?<![\d가-힣])[A-Z]?\d{3,5}호(?:실)?|강의실\s?[A-Z]?\d{2,5}호?/;
export const RE_SCOPE =
  /(?:(?:ch|chapter)\.?\s?\d{1,2}\s?[~-]\s?\d{1,2}|제?\d{1,3}\s?(?:장|단원|과|강|주차|쪽|페이지)?\s?(?:~|-|부터)\s?제?\d{1,3}\s?(?:장|단원|과|강|주차|쪽|페이지)(?:까지)?)/i;
export const DATE_LABEL = /(?:일시|날짜|일자|시험일|기한|마감일?|기간|언제)\s?[:은는]?/;

export const kindsOf = (cues: Cue[]): Set<Kind> => new Set(cues.map((c) => c.kind));

interface Spot {
  start: number;
  cue: Cue;
}
interface Spots {
  all: Spot[];
  /** 시험, 과제처럼 종류가 분명한 단서만 */
  main: Spot[];
}

/** 같은 줄에 있는 단위들의 단서를 줄 안의 위치 순으로 모은다. */
export function spotsOf(units: Unit[], kind?: Kind): Spots {
  const all = units.flatMap((u) => u.cues.map((cue) => ({ start: u.at + cue.at, cue }))).filter((s) => kind === undefined || s.cue.kind === kind);
  return { all, main: all.filter((s) => !s.cue.generic) };
}

function nearest(spots: Spot[], d: DateToken): Spot | undefined {
  const i = lowerBound(spots, d.end);
  const before = spots[i - 1];
  const after = spots[i];
  if (!before || !after) return before ?? after;
  return d.start - before.start <= after.start - d.end ? before : after;
}

/** 가장 가까운 단서의 종류. 날짜가 하나면 분명한 단서(시험, 과제)를 마감·제출보다 먼저 본다. */
export function nearestKind(spots: Spots, d: DateToken, crowded = false): Kind | null {
  return ((crowded ? undefined : nearest(spots.main, d)) ?? nearest(spots.all, d))?.cue.kind ?? null;
}

/** 줄이 여러 개인 묶음에서 고를 때 쓴다. */
export function nearestAcross(units: Unit[], d: DateToken): Kind | null {
  let best: Kind | null = null;
  let score = Infinity;
  for (const u of units) {
    for (const c of u.cues) {
      const at = u.at + c.at;
      const s = (at >= d.end ? at - d.end : d.start - at) + (c.generic ? 100_000 : 0);
      if (s < score) {
        score = s;
        best = c.kind;
      }
    }
  }
  return best;
}

const spotCache = new WeakMap<Unit, Record<Kind, Spots>>();

/** 단위 안에서 날짜와 가장 가까운 그 종류의 단서 */
export function nearestCue(u: Unit, kind: Kind, d: DateToken): Cue | undefined {
  let own = spotCache.get(u);
  if (!own) spotCache.set(u, (own = { exam: spotsOf([u], 'exam'), assignment: spotsOf([u], 'assignment') }));
  return (nearest(own[kind].main, d) ?? nearest(own[kind].all, d))?.cue;
}
