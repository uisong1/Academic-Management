import { type Cue, type DateToken, HOLE, type Kind, lowerBound, MSG, type Unit } from './types';
import { CHANGED_DOC, findCues, kindsOf, RE_PLACE } from './cues';

// ── 날짜의 임자 ───────────────────────────────────────────────────────
//
// "시험 범위는 10/16에 알려드리겠습니다"의 날짜는 시험이 아니라 범위를 알리는 날이다.
// 날짜가 들어 있는 절에서 무엇이 주어이고 어떤 서술어로 끝나는지를 보고 가린다.

/** 절이 끝나는 자리. 날짜나 시각 바로 앞의 쉼표는 끊지 않는다. */
const RE_CLAUSE = /[,;](?!\s*\u0001)|\s\/{1,2}\s|그리고\s|(?<=(?<!참|최|광|창|사)고|[가-힣]며|[은는한인]데|[으하]니|지만)\s/g;

const EVENT_WORD = '중간고사|기말고사|쪽지\\s?시험|시험|고사|퀴즈|과제물?|숙제|레포트|리포트|보고서|제출|마감';
// 그 자체로 시험·과제와 다른 일. 붙은 날짜는 언제나 이 일의 날짜다.
const OTHER_NOUN =
  '질의\\s?응답|질문|질의|문의|Q\\s?&\\s?A|채점|해설|결과|성적|신청|접수|편성|구성|배정|피드백|면담|상담|설명회|특강|모범\\s?답안|정답|이의|후기|리뷰|복습|오류|투표|설문';
// 시험·과제에 딸린 것. 날짜가 일정일 수도 있어서 뒤에 오는 말까지 본다.
// 학생이 낼 수 없는 것. 뒤에 "올려 주세요"가 와도 과제의 마감이 아니다. 여기 없는 말(결과, 후기, 설문 …)은 낼 수도 있다.
const NEVER_HANDED = '질의\\s?응답|질문|질의|문의|Q\\s?&\\s?A|채점|성적|신청|접수|편성|구성|배정|면담|상담|설명회|특강|이의|오류';
const PART_NOUN =
  '범위|장소|강의실|고사장|주제|내용|방식|방법|형식|형태|준비물|점수|배점|비율|반영|(?<!발표\\s?)자료|문제|유형|기준|규정|대상|좌석|유의\\s?사항|주의\\s?사항|계획|난이도|제목|분량|목록|명단|공지(?=[은는이가을를])|안내(?=[은는이가을를])';
const NOUN_END = `(?:들|일)?(?=[은는이가을를도의]|\\s|:|에\\s|만|까지|[)\\]]|\\u0001|$)(?!\\s?(?:중간고사|기말고사|시험|퀴즈|과제|숙제|레포트|리포트|보고서|및|와|과|·)(?![가-힣]*\\s?(?:후|뒤)))`;
const RE_ATTRIBUTE = new RegExp(
  `^물?\\s?#?\\d{0,2}(?:차|번|회차?)?(?:\\s?(?:${EVENT_WORD}))*` +
    `(?:(\\s?(?:에|와|과)?\\s?(?:관련|관한|대한|대해|관해)(?:된|하여|서)?)|(?![은는이가을를]\\s))` +
    `(?:\\s?(?!일정|날짜|일시|일자|시간)[가-힣]{1,6}?){0,2}?\\s?(?:(${OTHER_NOUN})|(${PART_NOUN}))${NOUN_END}`,
  'i',
);
const RE_ABOUT = /^물?\s?#?\d{0,2}(?:차|번)?\s?(?:(?:에|와|과)?\s?(?:관련|관한|대한|대해|관해)|[을를]\s?위(?:한|해))/;
/** 제목 아래 줄에서 날짜 바로 앞의 이름씨: "질문은 10/19까지", "주제 선정: 10/16" */
const RE_ROW_NOUN = new RegExp(`(?:${OTHER_NOUN}|${PART_NOUN})(?:\\s[가-힣]{1,3})?\\s?[은는이가을를도]?\\s?:?\\s?$`, 'i');
const RE_PART = new RegExp(`^(?:${PART_NOUN})$`);
const RE_NEVER = new RegExp(`(?:${NEVER_HANDED})(?:들|일)?$`, 'i');
const RE_OTHER_TOPIC = new RegExp(`(${OTHER_NOUN})[은는]\\s?$`, 'i');

interface Attribute {
  /** 단위 안에서 이름씨가 끝나는 자리 */
  end: number;
  other: boolean;
  /** 이름씨 자체. "결과", "범위" */
  noun: string;
  about: boolean;
}

/** 단서가 "시험 범위", "과제 질문"처럼 다른 말을 꾸미기만 하는가 */
function attributeOf(rest: string, cue: Cue): Attribute | null {
  const from = cue.at + cue.word.length;
  const next = rest.slice(from, from + 40);
  const m = RE_ATTRIBUTE.exec(next);
  if (m) return { end: from + m[0].length, other: m[2] !== undefined, noun: m[2] ?? m[3]!, about: m[1] !== undefined };
  const about = RE_ABOUT.exec(next);
  return about ? { end: from + about[0].length, other: false, noun: '', about: true } : null;
}

const strongest = (cues: Cue[]): Cue[] => (cues.some((c) => !c.generic) ? cues.filter((c) => !c.generic) : cues);

/** 서술어로 끝나는가. 이름씨로 끝난 글은 서술어로 가리지 않는다. */
const PREDICATE = /(?:니다|니까|[가-힣]요|한다|된다|는다|난다|온다|린다|본다|하고|되고|하며|되며|[하되]는데|[가-힣](?:함|됨|음)|죠|지요|[하되]?래|대)$/;
const DO = '(?:합니다|합시다|해요|해\\s?[주오야]|하겠|하세|하시|할|한다|하기|하고|하며|하는|하면|했|함|됩니다|된다|되며|되고|돼요|됨|되겠|될)';
const HAPPEN = `(?:진행|실시|시행|시작|개최|예정|응시|참석)|^\\s?확정|(?<![가-힣])${DO}|(?:시험|고사|퀴즈|과제|숙제|레포트|리포트|보고서|마감|제출|예정)\\s?(?:이|가|은|는|도)?\\s?있|^\\s?(?:에|에도|까지)?\\s?있|으?로\\s?(?:확정|결정|정해|정했|정하|잡|공지|안내)|잊지|챙기|기억`;
const TAKE_EXAM = new RegExp(`(?<![가-힣])(?:보(?:고(?!서)|[며는세면러기니려시도]|겠|았)|봅|봐|볼(?=\\s|게|거)|본(?=다|\\s|대)|봄$|치[르릅러며는세기룹]|치고|칩|칠(?=\\s|게)|친다|쳐)|(?:시험|고사|퀴즈)[을를]?\\s?(?:보|봅|봐|볼|본|치|칩|칠)|열립|열려|열릴|오세|와\\s?주`);
const HAND_IN = new RegExp(
  `제출|마감|까지\\s?가능|(?<![가-힣])내(?:\\s?(?:주세|주시|주십|주면|야)|[세시셔면고기도라는])|까지[^\u0001]{0,20}(?<![가-힣])(?:냅|낼|내겠)|업로드|푸시|커밋|올려(?!\\s?(?:두|드|놓))|올리(?:세|시|면|기|고|도록)|보내\\s?(?:주|야|세|시)|전송|완성|작성|풀어|풀고|가져|받습|받아|받음|받을|끝내|마쳐|마치세|지켜|까지(?:\\s\\S{1,12}(?:로|에|에서))?\\s?(?:꼭\\s?|반드시\\s?)?(?:부탁|바랍)`,
);
/** 글쓴이가 하겠다는 말이거나 저절로 되는 일. 학생에게 내라는 말이 아니다. */
const PROMISE = /(?<!받)겠|(?<!부탁\s?)(?:드리|드립|드려|드릴)|게요|[가-힣]\s?예정|(?<![면야]\s?)[되됩될돼]|받을\s?수|받아\s?가|가져\s?가|(?:공개|발표|게시|공지)(?:한다|합니다|해요)|나옵|나와|올라|올려\s?(?:두|둡|놓)(?!\s?세요)|올립니다/;
const REQUEST = /(?:[면야]\s?(?:됩|돼|된|합|해)|주세요|주십시오|주시기|주셔야|주시면|줘|하세요|하십시오|하시기|할\s?것|해야|바랍니다|바라요|부탁)/;
/** 부탁이지만 결과물을 내는 일이 아닌 것 */
const NOT_HANDING = /알려|말씀|정해|정하|골라|고르|선택|확인|참고|읽어|예습|복습|신청|연락|문의|질문/;
const HANDS_IN = new RegExp(HAND_IN);
const HAPPENS = new RegExp(HAPPEN);
/** 알리거나 나눠 주는 말로 끝나면 시험을 보거나 과제를 내는 날이 아니다. */
const TELLS = /(?:알려|알리|알릴|말씀|다룹|다뤄|다루|보여)[가-힣]*(?:\s?[가-힣]{1,6})?$/;
/** 서술격 조사 "입니다" 앞에 와도 일정의 뜻이 그대로인 말 */
const COPULA = /^(?:[\u0001\s,()~]|장소[는은]|까지|부터|에서|에|로|시작|진행|예정|마감|제출|필수|기한|종료|대면|비대면|온라인|오프라인|필기|실기|서술형|객관식|오픈\s?북|이|시험|중간고사|기말고사|고사|퀴즈|과제물?|숙제|레포트|리포트|보고서|일|날|\d)*(?:입니다|이에요|예요|에요|이다|임|이래요?|이고|이며|이라고\S*|였\S*|이었\S*)/;
const DECIDE = /확정|결정|정하|정합|정할|공지|안내|발표|알려|알리|공개/;
const COVERED = /수업|강의|배운|배울|진도|내용|분량|까지/;
// 일정 자체를 가리키는 말이라 주어로 와도 괜찮다.
const SCHEDULE = /(?:일시|일정|일자|날짜|시간|시각|기간|기한|마감일?|제출일?|시험일|요일|장소|강의실|때|날|[\u0001)\]]|\d(?:차|번|반|분반)?)$/;
const RE_SUBJECT = /(?:^|\s)([^\s\u0001]{1,12}?)(?:은|는|이|가)(?=\s)/g;

/** "보내 주시면 확인하겠습니다"는 앞부분이 부탁이므로 글쓴이의 약속으로 보지 않는다. */
function promises(spoken: string): boolean {
  const first = spoken.split(/(?<=[가-힣](?:면|야|요))\s/, 1)[0]!;
  return PROMISE.test(HANDS_IN.test(first) ? first : spoken);
}

/** 날짜 뒤의 말이 그날까지 무언가를 내라는 부탁인가 */
function asksHandIn(spoken: string): boolean {
  if (promises(spoken)) return false;
  return HANDS_IN.test(spoken) || (REQUEST.test(spoken) && !NOT_HANDING.test(spoken));
}

type Verdict = 'event' | 'doubt' | 'other';

const clauseCache = new WeakMap<Unit, { start: number }[]>();
function clausesOf(u: Unit): { start: number }[] {
  let cuts = clauseCache.get(u);
  if (!cuts) {
    cuts = [{ start: 0 }, ...[...u.rest.matchAll(RE_CLAUSE)].map((m) => ({ start: m.index + m[0].length }))];
    clauseCache.set(u, cuts);
  }
  return cuts;
}

/** 제출물일 수 있는 이름씨. "과제 자료를 보내 주세요"의 자료는 과제 자체다. */
const DELIVERABLE = /^(?:자료|파일|결과물|완성본|수정본|최종본)$/;

/**
 * 다른 일의 날짜로 보이지만 버리기에는 불확실한가.
 * 내라는 부탁이 뒤에 있으면 마감일 수 있고, 다음 절이 "바로 시작합니다"처럼 시험을 말하면 시험 날짜일 수 있다.
 */
function mayMatter(u: Unit, noun: string, gap: string, spoken: string, to: number): boolean {
  const asked = asksHandIn(spoken);
  // "과제 질문은 …까지 올려 주세요"는 빼지만 "과제 채점 기준 확인하고 …까지 올려 주세요"는 과제를 내라는 말이다.
  const never = RE_NEVER.test(noun) && !/(?:[아어여해]서|[가-힣]고|하여|[가-힣]해|며)\s*$/.test(gap);
  if (asked && !never) return true;
  // 낼 수도 있는 것에 "까지"가 붙었으면, 글쓴이가 하겠다거나 읽어 보라는 말이 분명할 때만 버린다.
  if (!never && !RE_PART.test(noun) && /^\s?까지/.test(spoken) && !promises(spoken) && !(REQUEST.test(spoken) && NOT_HANDING.test(spoken))) return true;
  if (to >= u.rest.length) return false;
  const cuts = clausesOf(u);
  const following = u.rest.slice(to, Math.min(cuts[lowerBound(cuts, to + 1)]?.start ?? u.rest.length, to + 80));
  const next = following.replace(/[\s.!~]+$/, '');
  if (next.includes(HOLE) || PROMISE.test(next)) return false;
  return /^\s*(?:바로|곧바로|곧장|즉시|이어서)?\s*(?:시작|진행|응시)/.test(next) || (!never && HANDS_IN.test(next) && REQUEST.test(next));
}

/** 이 날짜가 시험·마감의 날짜인지(event), 알 수 없는지(doubt), 분명히 다른 일의 날짜인지(other) */
function judge(u: Unit, d: DateToken): Verdict {
  const cuts = clausesOf(u);
  const at = d.start - u.at;
  const end = (d.to ?? d).end - u.at;
  const next = lowerBound(cuts, at + 1);
  // 아주 긴 절은 날짜 둘레만 본다.
  const from = Math.max(cuts[next - 1]!.start, at - 160);
  const to = Math.min(cuts[lowerBound(cuts, end)]?.start ?? u.rest.length, end + 120);
  const cues = strongest(u.cues.slice(lowerCue(u.cues, from), lowerCue(u.cues, to)));
  const tail = u.rest
    .slice(end, to)
    .replace(/\([^)\n]{0,60}\)/g, ' ')
    .replace(/[\s,;/.!?~^ㅋㅎㅠㅜ)\]]+$/, '');
  const spoken = tail.replace(/^[\u0001\s),]+/, ' ');
  const kinds = kindsOf(cues.length > 0 ? cues : strongest(u.cues.slice(0, 50)));
  const happens = predicateFits(spoken, kinds);

  if (cues.length === 0) {
    const lead = u.rest.slice(from, at);
    const subject = [...lead.matchAll(RE_SUBJECT)].at(-1)?.[1];
    if (u.cues.length === 0) {
      // 제목이 위에 있는 줄. 주어가 과목 이름일 수도, "뒤풀이는"처럼 다른 일일 수도 있다.
      const topic = PREDICATE.test(spoken) ? RE_OTHER_TOPIC.exec(lead)?.[1] : undefined;
      if (topic) return mayMatter(u, topic, '', spoken, to) ? 'doubt' : 'other';
      if (!happens || (!/\d/.test(lead) && RE_ROW_NOUN.test(lead))) return 'doubt';
      const known = !subject || SCHEDULE.test(subject) || /중간|기말/.test(subject);
      return known || !PREDICATE.test(spoken) || COPULA.test(spoken) || TAKE_EXAM.test(spoken) || HAND_IN.test(spoken) ? 'event' : 'doubt';
    }
    if (subject !== undefined && !SCHEDULE.test(subject)) return 'doubt';
    const around = strongest(u.cues.slice(0, 50)).map((c) => attributeOf(u.rest, c));
    return happens && !around.every((a) => a?.other) ? 'event' : 'doubt';
  }

  const handsWork = kinds.size === 1 && kinds.has('assignment') && HANDS_IN.test(spoken) && REQUEST.test(spoken) && !promises(spoken);
  const attributes = cues.map((c) => attributeOf(u.rest, c));
  if (attributes.some((a) => a === null)) {
    // "시험 총평은 10/28에 하겠습니다"처럼 단서 뒤에 다른 주어가 이어지면 그 말의 날짜다.
    const cue = cues.filter((c) => c.at < at).at(-1);
    const subject = cue && [...u.rest.slice(cue.at + cue.word.length, at).matchAll(RE_SUBJECT)].at(-1)?.[1];
    const named = kinds.has('assignment') && (findCues(tail).some((c) => c.generic) || (handsWork && subject !== undefined && DELIVERABLE.test(subject)));
    if (happens && (!subject || SCHEDULE.test(subject) || named)) return 'event';
    // "시험 날짜는 10/16에 공지합니다"
    const about = u.rest.slice(from, at);
    return /(?:일정|날짜|일시|시간|일자)[은는을를]?\s*$/.test(about) && /^\s?(?:에|까지)/.test(spoken) && DECIDE.test(spoken) ? 'other' : 'doubt';
  }
  const a = attributes.at(-1)!;
  const forward = a.end <= at;
  const gap = forward ? u.rest.slice(a.end, at) : u.rest.slice(a.end, to);
  const joined = gap.replace(/^\s?(?:[은는이가을를도의:]|에\s)?[\s,]*/, '');
  const handedIn = findCues(tail).some((c) => c.generic);
  const drop = (): Verdict => (mayMatter(u, a.noun, forward ? gap : '', spoken, to) ? 'doubt' : 'other');
  if (a.other) return !handedIn && !/,/.test(gap) && (forward || /^\s?(?:에|까지|부터)/.test(spoken)) ? drop() : 'doubt';
  if (a.about) return 'doubt';
  // "과제 자료는 …까지 보내 주세요", "과제 주제는 자유롭게 정해 …까지 보내 주세요"에서 내는 것은 과제다.
  if (forward && handsWork) {
    if ((DELIVERABLE.test(a.noun) && joined === '') || /^자유(?:롭게|로)\s/.test(joined)) return 'event';
  }
  // "범위는 1~6장, 10/22 15:00"처럼 딸린 말의 값이 이미 나왔으면 날짜는 시험의 것이다.
  if (/\d/.test(joined) || RE_PLACE.test(joined) || /[가-힣a-z]{2}[^,]*,/i.test(joined)) return happens ? 'event' : 'doubt';
  // "시험 장소가 4/27 15:00 101호에서 204호로 변경"의 날짜는 시험 날짜일 수 있다.
  if (handedIn || CHANGED_DOC.test(spoken)) return 'doubt';
  const covered = forward && /범위[은는이가:\s]*$/.test(u.rest.slice(from, at)) && COVERED.test(spoken) && !spoken.includes(HOLE);
  return covered || (PREDICATE.test(spoken) && !happens) ? drop() : 'doubt';
}

function lowerCue(cues: Cue[], at: number): number {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid]!.at < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 날짜 뒤의 서술어가 시험을 보거나 과제를 내는 말인가. 서술어가 없으면 따지지 않는다. */
function predicateFits(spoken: string, kinds: Set<Kind>): boolean {
  if (!PREDICATE.test(spoken)) return true;
  const plan = spoken.replace(/예정(?:이다|이래요?|이에요|입니다|임)$/, '');
  if (plan === spoken && /(?:입니다|이에요|예요|에요|이다|이래요?)$/.test(spoken)) return COPULA.test(spoken.replace(RE_PLACE, ' '));
  if (/^[\u0001\s]*(?:까지|에)?\s*$/.test(plan)) return true;
  if (TELLS.test(spoken)) return false;
  const unknown = kinds.size === 0;
  return HAPPENS.test(plan) || ((unknown || kinds.has('exam')) && TAKE_EXAM.test(plan)) || ((unknown || kinds.has('assignment')) && HAND_IN.test(plan));
}

/** 공개, 휴강 같은 말만 있는 단위에서도 무언가를 내라고 부탁한 날짜는 표시를 달아 남긴다. */
export function askedDates(u: Unit): DateToken[] {
  const cuts = clausesOf(u);
  return u.dates.filter((d) => {
    const at = d.start - u.at;
    const end = (d.to ?? d).end - u.at;
    const from = Math.max(cuts[lowerBound(cuts, at + 1) - 1]!.start, at - 60);
    const to = Math.min(cuts[lowerBound(cuts, end)]?.start ?? u.rest.length, end + 120);
    const spoken = u.rest.slice(end, to).replace(/[\s,;/.!?~^)]+$/, '');
    if (!/^[\u0001\s),]*까지/.test(spoken) || !asksHandIn(spoken) || new RegExp(NEVER_HANDED, 'i').test(u.rest.slice(from, at))) return false;
    d.issues.push(MSG.notEvent);
    return true;
  });
}

/** 다른 일의 날짜는 빼고, 알 수 없는 날짜에는 표시를 남긴다. 남길 날짜를 돌려준다. */
export function ownDates(u: Unit): DateToken[] {
  return u.dates.filter((d) => {
    const verdict = d.weak ? 'event' : judge(u, d);
    if (verdict === 'doubt') d.issues.push(MSG.notEvent);
    return verdict !== 'other';
  });
}

/**
 * 날짜가 다른 줄에 있을 때 제목으로 쓸 수 있는 줄인가.
 * "시험 범위", "과제 질문"처럼 딸린 것만 적은 제목 아래의 날짜는 시험 날짜가 아닐 수 있다.
 */
export function titleOwnsDate(title: Unit, labelled: boolean): boolean {
  const cues = strongest(title.cues.slice(0, 50));
  const attributes = cues.map((c) => attributeOf(title.rest, c));
  if (cues.length === 0 || attributes.some((a) => a === null)) return true;
  if (attributes.some((a) => a!.other)) return false;
  const rest = title.rest.slice(attributes.at(-1)!.end, attributes.at(-1)!.end + 80);
  const written = /^\s?:\s?[가-힣a-z]{2}/i.test(rest) && !/아래|다음|추후|공지|안내|미정|별도/.test(rest);
  return labelled || (!attributes.some((a) => a!.about) && (written || /\d/.test(rest) || RE_PLACE.test(rest)));
}

// ── 덧붙인 말 ─────────────────────────────────────────────────────────

const ALLOWANCE = new RegExp(
  '(?:오픈|클로즈드?)\\s?(?:북|노트)(?:\\s?(?:시험|방식))?|(?:사용|지참|반입|참고|소지|휴대|활용)\\s?(?:은|이|도)?\\s?(?:가능|불가|금지|허용)|(?<!\\u0001\\s?(?:부터|이후|후|에)?(?:는|에는)?\\s?)(?:입실|입장|응시)\\s?(?:은|이)?\\s?(?:불가|금지)|(?:지각[가-힣]*|늦으면)\\s(?:입실|입장|응시)할\\s?수\\s?없|(?:늦|잊|어렵|쉽|길|짧|많|적|복잡하|까다롭)지\\s?않',
  'g',
);
/** 시험·과제 앞에 붙어 본래 일정이 아님을 나타내는 말 */
const EXTRA_EVENT = /(?:재|추가|보충|지각|늦은|중복|미|이후|별도|기한\s?후)\s?(?:시험|고사|퀴즈|과제|제출|응시)/g;
const ABOUT_SCHEDULE = /(?:일시|일정|일자|날짜|시간|시각|기간|기한|마감일?|제출일?|시험일|장소|강의실)$/;
const RE_TOPIC = /(?:^|\s)([^\s\u0001]{1,12}?)(?:은|는|도)\s/;

/**
 * 일정을 말하지 않는 덧붙임을 같은 길이의 빈칸으로 바꾼다.
 * "…15:00이고 재시험은 없습니다", "…, 질문은 게시판을 이용해 주세요"
 */
export function withoutAsides(rest: string): string {
  const text = rest.replace(ALLOWANCE, (s) => ' '.repeat(s.length));
  const cuts = [0, ...[...text.matchAll(RE_CLAUSE)].map((m) => m.index + m[0].length), text.length];
  let out = '';
  for (let i = 0; i + 1 < cuts.length; i++) {
    const clause = text.slice(cuts[i], cuts[i + 1]);
    out += isAside(clause) ? ' '.repeat(clause.length) : clause;
  }
  return out;
}

function isAside(clause: string): boolean {
  if (clause.includes(HOLE)) return false;
  const plain = clause.replace(EXTRA_EVENT, '재응시');
  if (findCues(plain).length > 0) return false;
  const topic = RE_TOPIC.exec(plain)?.[1];
  return topic !== undefined ? !ABOUT_SCHEDULE.test(topic) : /[가-힣]면\s\S{0,8}\s?(?:받지|안\s|불가|감점|0점)/.test(plain);
}

// ── 취소 ──────────────────────────────────────────────────────────────

const NEGATION = /없(?!이)|취소(?!는|\s?불가)|않|면제|생략|미실시|폐지|아니|안\s?(?:봄|봐|봅|보고|함|합|해요|내도|봐요)|받지\s?못/;
const RE_NOUN_PHRASE = /(?:^|\s)([^\s]{1,40}?)(?:은|는|이|가|도|을|를)(?=\s|$)/g;
const PAUSE = /(?:수업|강의|주|날|오늘|이번|올해|학기)에?$|\u0001/;

/** 절 안의 부정이 시험·과제 자체를 두고 하는 말인가 */
function clauseCancels(clause: string, needCue: boolean): Kind[] {
  const text = clause.replace(ALLOWANCE, (s) => ' '.repeat(s.length)).replace(EXTRA_EVENT, (s) => '가'.repeat(s.length));
  const m = NEGATION.exec(text);
  if (!m) return [];
  const cues = findCues(text);
  const main = strongest(cues);
  const kinds = [...kindsOf(main)];
  if (needCue && !main.some((c) => !c.generic)) return [];
  const all: Kind[] = kinds.length > 0 ? kinds : ['exam', 'assignment'];
  const before = text.slice(Math.max(0, m.index - 80), m.index);
  const isEvent = (s: string): boolean => findCues(s).length > 0 || PAUSE.test(s) || ABOUT_SCHEDULE.test(s) || /^#?\d+(?:차|번)?$/.test(s);

  const topic = [...before.matchAll(RE_NOUN_PHRASE)].at(-1)?.[1];
  const word = before.trim().split(/\s+/).at(-1) ?? '';
  if (topic !== undefined) return isEvent(topic) || (/않|안/.test(m[0]) && findCues(word).length > 0) ? all : [];
  if (cues.length === 0 && /(?:면|경우(?:에는?|엔)?|시(?:에는?)?|때는?)\s/.test(before)) return /취소|미실시|폐지/.test(m[0]) ? all : [];
  if (needCue) return cues.some((c) => c.at < m.index && m.index - c.at - c.word.length < 8) || cues.some((c) => c.at > m.index) ? all : [];
  // "준비물 없음", "예외 없음"은 일정과 상관없다.
  if (m[0] === '없' && /[가-힣]{2}$/.test(word) && !isEvent(word) && !/^(?:이제|아예|전혀|다시|그냥|결국|당분간|까지)$|[에로]$/.test(word)) return [];
  return all;
}

/** 취소되거나 없다고 적힌 종류. needCue면 시험·과제를 이름으로 부른 것만 센다. */
export function cancelledKinds(rest: string, needCue: boolean): Set<Kind> {
  const out = new Set<Kind>();
  if (!NEGATION.test(rest)) return out;
  const cuts = [0, ...[...rest.matchAll(RE_CLAUSE)].map((m) => m.index + m[0].length), rest.length];
  for (let i = 0; i + 1 < cuts.length; i++) for (const k of clauseCancels(rest.slice(cuts[i], cuts[i + 1]), needCue)) out.add(k);
  return out;
}

