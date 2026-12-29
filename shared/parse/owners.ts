import { type DateToken, HOLE, type Kind } from './types';
import { HARMLESS_CHANGE, RE_CUE } from './cues';
import { nameWords } from './words';

// ── 날짜가 어느 과제·시험의 것인가 ────────────────────────────────────
//
// "원래 안내한 5/11"은 바뀌기 전 날짜일 수도, 바뀌지 않은 다른 과제의 날짜일 수도 있다. 말만 보고는 알 수 없으므로
// 같은 과제·시험의 새 날짜가 글에 있을 때만 옛 날짜로 본다. 알 수 없으면 확인 필요와 함께 남긴다.

export const RE_SENTENCE = /(?<=[가-힣a-z)\]\u0001ㅋㅎ~])[.!?。]{1,5}\s{1,5}/gi;
const ITEM_WORD = '(?:고사|시험|퀴즈|과제|숙제|레포트|리포트|보고서|quiz|exam|midterm|assignment|homework)';
/** 쉼표 없이 이어진 절. 바로 뒤에 다른 시험·과제가 나올 때만 끊는다: "연기되었으며 퀴즈는", "연장합니다 과제 3은" */
const NEXT_ITEM = `(?<=[가-힣](?:며|만|데|음|됨|함|대|래|니다|어요|해요|돼요|에요|예요|세요))\\s(?=[^\\u0001,.]{0,14}${ITEM_WORD})`;
/** "번역 초고 제출", "원고 마감"의 고는 잇는 어미가 아니다. */
const AND = '(?<=[가-힣]고)(?<!(?:초|원|퇴|탈|광|창|참|최|사|경|권|신)고)\\s';
export const RE_CHUNK = new RegExp(`[,;|\\t]|\\s\\/{1,2}\\s|\\s및\\s|그리고|${AND}|·|${NEXT_ITEM}`, 'gi');
/** 절이나 문장이 끝나고 다른 일정이 시작될 수 있는 자리 */
export const RE_BREAK = new RegExp(`${RE_SENTENCE.source}|${RE_CHUNK.source}`, 'gi');
const RE_CLOSED = new RegExp(`${RE_BREAK.source}|[()\\n]`, 'gi');
const RE_LINE = new RegExp(`${RE_SENTENCE.source}|\\n`, 'i');

export const NEW_AFTER = /^\s?(?:으로|로)(?!\s?(?:제출|업로드|(?:예정|공지|안내|계획)(?:된|되었던|됐던|돼|되어|이던|이었)|잡혀|잡혔던))/;
export const MOVE = '(?:변경|연기|연장|옮|미루|미뤄|미뤘|미룹|미룬|늦추|늦춰|늦췄|늦춥|늘려|늘렸|늘립|늘어|당겨|당겼|당깁|앞당|바꾸|바꿔|바꿨|바뀌|바뀝|바뀐|조정|수정|정정)';
/** 바뀐 뒤의 날짜: "4/25로", "4/25까지로", "4/25까지 연장" */
export const NEW_DATE = new RegExp(`${NEW_AFTER.source}|^\\s?까지(?:로|\\s?${MOVE})|^\\s?(?:에\\s?)?${MOVE}`);
const MOVED = new RegExp(`${MOVE}|(?<![가-힣])새(?:로운)?\\s|미뤄|밀[려렸립]|→|⇒|->|=>`);
const DELAY = /연장|연기|미루|미뤄|미뤘|미룹|미룬|밀[려렸립]|늦추|늦춰|늦췄|늦춥|늘[려렸립어]/;
const HASTEN = /당겨|당겼|당깁|앞당/;

export const OLD_BEFORE = /(?:기존|원래|당초|변경\s?전|이전\s?일정|본래)[^\d\u0001\n]{0,14}$/;
/** 옛 날짜라는 것이 말만으로 분명한 것: "(기존 4/20)", "원래는 4/20이었습니다" */
const OLD_LABEL = /(?:기존|원래|당초|변경\s?전|이전\s?일정|본래)(?:[에엔]?는|에)?(?:\s?(?:마감일?|일정|날짜|일시|기한|시험일|제출일))?[은는]?\s?:?\s?$/;
const WAS = /^\s?(?:까지)?\s?(?:이었|였|이던)/;

const RE_TOPIC = /(?:^|[\s()\[\]])([^\s\u0001()\[\]]{1,14}?)(?:은|는|이|가)(?=\s)/g;
/** 새 일정을 여는 주어가 아니라 앞의 일정을 이어 말하는 주어 */
export const SAME_TOPIC = /(?:일정|날짜|일시|일자|시간|시각|마감일?|기한|기간|제출일?|시험일)$|^\d{1,2}(?:차|번)?$/;
const SPEAKER = /^(?:제|저|저희|우리|교수님?|조교님?|학과|학교|것|원래|기존|당초)$/;
const OTHERS = /나머지|다른|그\s?외|이외|그\s?밖/;

export interface Task {
  kind: Kind | null;
  word: string;
  num: string;
  /** "자료구조 과제"의 자료구조, "중간고사"의 중간 */
  extra: string[];
}

// 단서 목록에는 없지만 스스로 과제나 시험의 이름이 되는 말
const RE_TASK = new RegExp(
  `${RE_CUE.source}|(중간|기말|테스트)|(프로젝트|에세이|감상문|독후감|소감문|서평|초안|최종본|제안서|계획서|기획서|논문|발표|발제|토론|실습|포트폴리오)`,
  'gi',
);
const SPELLING: Record<string, string> = { 리포트: '레포트', quiz: '퀴즈', midterm: '중간고사', exam: '시험', 고사: '시험', assignment: '과제', homework: '과제', hw: '과제' };
const ORDER: Record<string, string> = { 첫: '1', 첫번째: '1', 두번째: '2', 둘째: '2', 세번째: '3', 셋째: '3' };

/** 글에 나온 과제·시험을 차례로 읽는다. "기말 과제"처럼 붙은 이름은 마지막 말 하나로 묶는다. */
export function tasksIn(text: string): Task[] {
  const out: Task[] = [];
  let end = -1;
  for (const m of text.matchAll(RE_TASK)) {
    if (m[3] !== undefined) continue;
    let word = m[0].toLowerCase().replace(/\s/g, '');
    word = SPELLING[word] ?? word;
    const joined = end >= 0 && /^\s?$/.test(text.slice(end, m.index));
    const lead = text.slice(Math.max(0, end, m.index - 40), m.index).split(RE_CLOSED).at(-1)!.split(HOLE).at(-1)!;
    let extra = nameWords(lead.replace(/(첫|두|세)\s번째/g, '$1번째'), 2);
    if (joined) {
      const last = out.pop()!;
      extra = [...last.extra, last.word === '시험' || last.word === '과제' ? '' : last.word].filter(Boolean);
    }
    const part = /^(중간|기말|쪽지)(?:고사|시험)?$/.exec(word);
    if (part) {
      extra = [...extra, part[1]!];
      word = '시험';
    }
    let num = /^\s?#?(\d{1,2})(?!\d|\s?(?:[%점장쪽개.]|월|일|시))/.exec(text.slice(m.index + m[0].length, m.index + m[0].length + 8))?.[1] ?? '';
    extra = extra.filter((x) => {
      const order = ORDER[x] ?? /^(\d{1,2})(?:차|번|번째|회차?)?$/.exec(x)?.[1];
      if (order) num ||= order;
      return !order;
    });
    out.push({ kind: m[1] || m[4] ? 'exam' : 'assignment', word, num: num.replace(/^0/, ''), extra });
    end = m.index + m[0].length;
  }
  return out;
}

/** 번호나 이름 없이 부른 시험·과제. "중간고사 4/20 시험을 4/27로"의 시험은 중간고사와 같은 것이다. */
const isBare = (t: Task): boolean => /^(?:시험|과제|숙제)$/.test(t.word) && t.num === '' && t.extra.length === 0;
const shares = (x: string, list: string[]): boolean => list.some((y) => x.includes(y) || y.includes(x));

/** 두 이름이 서로 다른 것을 가리키는가 */
export function conflicts(a: Task, b: Task): boolean {
  if (a.kind !== b.kind) return true;
  if (isBare(a) || isBare(b)) return false;
  return a.word !== b.word || a.num !== b.num || (a.extra.length > 0 && b.extra.length > 0 && !a.extra.some((x) => shares(x, b.extra)));
}

/** 옛 날짜의 이름이 새 날짜의 이름과 같다고 할 수 있는가. 옛 이름에만 있는 말이 있으면 다른 것일 수 있다. */
function sameTask(old: Task, now: Task): boolean {
  if (old.kind !== now.kind || (old.num !== '' && old.num !== now.num)) return false;
  return (old.word === now.word || isBare(old)) && old.extra.every((x) => shares(x, now.extra));
}

export interface Dated {
  /** 줄을 이은 글에서의 자리. 끝은 바로 뒤에 붙은 시각까지다. */
  start: number;
  end: number;
  token: DateToken;
}

interface Owned {
  task: Task | null;
  /** 날짜가 든 절에서 바로 이름을 읽었는가 */
  named: boolean;
}

/** 날짜마다 임자를 정한다. 같은 절의 앞, 같은 절의 뒤, 앞 날짜부터 여기까지, 앞 날짜의 임자 순으로 찾는다. */
export function ownersOf(text: string, dates: Dated[]): Owned[] {
  const out: Owned[] = [];
  dates.forEach((d, i) => {
    const prev = dates[i - 1];
    const gap = text.slice(prev ? prev.end - 1 : 0, d.start);
    const before = gap.split(RE_CLOSED).at(-1)!;
    // 문장 부호 앞의 글자를 함께 봐야 문장이 끝난 것을 안다.
    const after = text.slice(d.end - 1, dates[i + 1]?.start ?? text.length).split(RE_CLOSED)[0]!;
    const other = OTHERS.exec(before)?.[0];
    const topic = [...` ${before}`.matchAll(RE_TOPIC)].at(-1)?.[1];
    const own = tasksIn(before).at(-1);
    const foreign = other ?? (own === undefined && topic !== undefined && !SAME_TOPIC.test(topic) && !SPEAKER.test(topic) ? topic : undefined);
    if (foreign !== undefined) out.push({ task: { kind: null, word: foreign, num: '', extra: [] }, named: true });
    else if (own) out.push({ task: own, named: true });
    else {
      const next = tasksIn(after)[0];
      if (next) out.push({ task: next, named: true });
      else out.push({ task: tasksIn(gap).at(-1) ?? out[i - 1]?.task ?? null, named: false });
    }
  });
  return out;
}

const DAY = 86_400_000;

/** 옛 날짜로 보이는 i번째 날짜 곁에 같은 과제·시험의 새 날짜가 있는가 */
export function isReplaced(text: string, dates: Dated[], owners: Owned[], isOld: (i: number) => boolean, i: number): boolean {
  const old = dates[i]!;
  const mine = owners[i]!;
  const explicit = !mine.named && (OLD_LABEL.test(text.slice(Math.max(0, old.start - 24), old.start)) || WAS.test(text.slice(old.end, old.end + 8)));
  for (let j = Math.max(0, i - 6); j <= i + 6 && j < dates.length; j++) {
    const now = dates[j]!;
    if (j === i || now.token.weak || isOld(j)) continue;
    const theirs = owners[j]!.task;
    if (mine.task && theirs ? !sameTask(mine.task, theirs) : Math.abs(i - j) > 1) continue;
    const tail = text.slice(now.end - 1, Math.min(dates[j + 1]?.start ?? text.length, now.end + 200)).split(RE_LINE)[0]!;
    const around = `${text.slice(Math.max(dates[j - 1]?.end ?? 0, now.start - 200), now.start)}${tail}`.replace(HARMLESS_CHANGE, ' ');
    if (!MOVED.test(around) && !NEW_DATE.test(tail.slice(1)) && !(j === i - 1 && explicit)) continue;
    // 연장했다는데 옛 날짜가 새 날짜보다 늦으면 다른 일정이다. 이미 지나 이듬해로 읽은 날짜는 견주지 않는다.
    const delayed = DELAY.test(around) && !HASTEN.test(around);
    const later = old.token.date === null || now.token.date === null ? 0 : (Date.parse(old.token.date) - Date.parse(now.token.date)) / DAY;
    const after = later > 0 && later < 180;
    if (delayed && after) continue;
    // 이름 없이 "원래 안내한 5/11까지는"이라고만 하면 앞에 나온 과제의 옛 날짜인지 알 수 없다.
    if (!mine.named && j < i && !explicit && !delayed) continue;
    return true;
  }
  return false;
}

/** 새 일정을 여는 주어가 있는가 */
export const opensOther = (text: string): boolean => {
  const topic = [...` ${text}`.matchAll(RE_TOPIC)].at(-1)?.[1];
  return topic !== undefined && !SAME_TOPIC.test(topic) && tasksIn(topic).length === 0;
};
