import { type Candidate, type DateToken, HOLE, type Kind, type Unit } from './types';
import { nearestCue, OFFICE, RE_PLACE, RE_SCOPE } from './cues';

// ── 장소, 범위, 제출 방법, 제목 ───────────────────────────────────────

const RE_LABELED = {
  place: /(?:장소|강의실|고사장|시험장)\s?[:은는]\s?([^\n\t|]{1,60})/,
  scope: /범위\s?[:은는]\s?([^\n\t|]{1,120})/,
  submit: /제출\s?(?:처|방법|방식|장소)?\s?:\s?([^\n\t|]{1,60})/,
};
const RE_SUBMIT = /((?:LMS|이메일|메일|e-?mail|구글\s?폼|스마트\s?캠퍼스|e-?class|클래스룸|깃허브|github|과제함|출력물|인쇄물|종이)(?:\s?과제함)?)/i;

const tidy = (s: string): string =>
  s
    .replace(/[\u0001\s]+/g, ' ')
    .replace(/^[\s,.:;/|\-]+|[\s,.:;/|\-(]+$/g, '')
    .replace(/(?:입니다|이에요|예요)$/, '')
    .replace(/(?:에서|으로|로)?\s?(?:진행|실시|시행)(?:합니다|됩니다|해요)?$/, '')
    .trim();

/** 날짜나 다음 절이 이어지면 그 앞까지만 범위로 읽는다. */
function labelledScope(u: Unit): string {
  const m = RE_LABELED.scope.exec(u.text);
  if (!m) return '';
  const from = m.index + m[0].length - m[1]!.length;
  const hole = u.rest.slice(from, from + m[1]!.length).indexOf(HOLE);
  return (hole < 0 ? m[1]! : m[1]!.slice(0, hole)).split(/이고\s|이며\s/)[0]!;
}

export function details(units: Unit[], kind: Kind): Pick<Candidate, 'place' | 'scope' | 'submitMethod'> {
  let place = '';
  let scope = '';
  let submitMethod = '';
  for (const u of units) {
    // 한 줄에 여러 항목을 적은 글은 " / "나 쉼표 뒤 다른 항목 이름에서 끊는다.
    const cut = (s: string): string => tidy(s.split(/\s\/\s|[,;.]\s?(?=(?:장소|범위|시간|일시|제출|준비물)\s?[:은는])/)[0]!);
    place ||= cut((RE_LABELED.place.exec(u.rest)?.[1] ?? '').replace(/^.*\u0001[\s,/]*/, '')).replace(/^(?:미정|추후|별도).*$/, '');
    scope ||= cut(labelledScope(u));
    if (kind === 'assignment') {
      const value = RE_LABELED.submit.exec(u.rest)?.[1] ?? '';
      if (!value.includes(HOLE)) submitMethod ||= cut(value);
    }
  }
  for (const u of units) {
    if (u.dropped || OFFICE.test(u.text)) continue;
    place ||= RE_PLACE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'exam') scope ||= RE_SCOPE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'assignment') submitMethod ||= RE_SUBMIT.exec(u.text)?.[1] ?? '';
  }
  return { place, scope: scope.replace(/(까지)까지$/, '$1'), submitMethod };
}

const TITLE_NOISE =
  /\[[^\]\n]{0,30}\]|\([^)\n]{0,60}\)|(?:일시|날짜|일자|시험일|기한|기간|시간|장소|안내|공지|일정표?|계획|시간표)(?=[\s:]|$)|^[\s\-*•·▶■□○●◦※✔☆★◆◇#]{1,8}|^\s?\d{1,2}[.)]\s/g;

/** 받침에 맞는 조사가 붙은 말("교수님이", "수업시간에")은 과목 이름이 아니라 앞 문장의 찌꺼기다. */
function isLeftover(word: string): boolean {
  if (/[가-힣](?:에서|에게|께서|한테|에|라고|다고|으로|(?:그|원래|기존|예정|계획|일정)대로|에는|까지였던|까지인)$/.test(word)) return true;
  if (/(?:평가|국가|작가|전문가|추가|주가|물가|원가|증가|풀이|놀이|길이|높이|깊이|차이)$/.test(word)) return false;
  const m = /([가-힣])([은는이가을를])$/.exec(word);
  if (!m || word.length < 3) return false;
  const closed = (m[1]!.charCodeAt(0) - 0xac00) % 28 > 0;
  return closed === '은이을'.includes(m[2]!);
}

/** 토큰 바로 뒤에 남은 조사와 잇는말: "4/22에는", "4/27로", "그리고 퀴즈" */
const PARTICLE =
  '(?:으로는?|로는?|에는?|에도|에만|에서는?|까지(?:는|의|인|였던|로|이며|이고)?|부터는?|이고|이며|이라|이었던|였던|이던|인|일|자|날|은|는|이|가|을|를|의|와|과|도|만)';
const RE_GLUED = new RegExp(`\\u0001${PARTICLE}(?=[\\s,.]|$)`, 'g');
const RE_LEADING = new RegExp(`^(?:(?:${PARTICLE}|그리고|단|다만|또한?|하지만|그러나|한편|그대로|예정대로|원래대로|기존대로)\\s+)+`);
/** 종류를 말하지 못하는 말만 남은 제목 */
const ONLY_GENERIC = /^(?:제출|마감|기한|최종|지각|추가|시간|일시|날짜|due|deadline|date|\s|\d)*$/i;

/** 조사로 시작하지 않게 다듬는다. "마감", "제출"처럼 이름이 없으면 종류 이름을 쓴다. */
export function cleanTitle(title: string, kind: Kind): string {
  const name = title.replace(RE_LEADING, '').trim();
  return name === '' || ONLY_GENERIC.test(name) ? (kind === 'exam' ? '시험' : '과제') : name;
}

/** 단서까지의 앞말 세 낱말과 뒤따르는 번호를 제목으로 쓴다. */
export function phrase(u: Unit, kind: Kind, d: DateToken): string {
  const cue = nearestCue(u, kind, d);
  if (!cue) return '';
  const head = u.rest
    .slice(Math.max(0, cue.at - 40), cue.at)
    .replace(RE_GLUED, HOLE)
    .split(/[\u0001,;:|\t()\[\]!?.]/)
    .at(-1)!
    .replace(TITLE_NOISE, ' ')
    .replace(RE_SCOPE, ' ')
    .split(/\s+/)
    .filter((w) => w && !new RegExp(`^${PARTICLE}$`).test(w) && !/까지$|^(?:때문에|오전|오후|저녁|아침|밤|새벽|아|야|그리고|단|다만|학기|이에|따라|(?:예정|마감)(?:된|인|이던|이었던)|또|또한|하지만|그러나|한편|변동|변경|없이|및|이번|본|우리|얘들아|안녕하세요|대신|원래|기존|위|아래|\d{1,2}[.)]?|[-*•·▶■□○●◦※~]+)$/.test(w))
    .reduce<string[]>((kept, w) => (isLeftover(w) ? [] : [...kept.slice(-2), w]), []);
  const tail = /^\s?#?\d{1,2}(?!\d|\.\d|\s?(?:[%점/월~장주]|일(?!정|시|자)|시(?!험|간)))(?:차)?/.exec(u.rest.slice(cue.at + cue.word.length))?.[0] ?? '';
  const after = u.rest.slice(cue.at + cue.word.length + tail.length);
  const course = /^\s?\(([가-힣a-z][가-힣a-z ]{1,14}\d?)\)/i.exec(after)?.[1] ?? '';
  return tidy([course, ...head, cue.word.replace(/\s/g, '') + tail].join(' ')).slice(0, 60);
}

/** 목록 줄에서 과목 이름으로 보이는 앞부분 */
export function rowName(u: Unit): string {
  const s = u.rest.slice(0, 200).replace(RE_GLUED, HOLE).replace(TITLE_NOISE, ' ').split(/[\u0001:|\t(,/]/).map((x) => x.replace(TITLE_NOISE, ' ').trim());
  const found = s.find((x) => /[가-힣a-z]{2}/i.test(x) && !/^(?:까지|에서|입니다|에\s)/.test(x)) ?? '';
  const name = found.replace(/[\s.!?~]+$/, '');
  // "교수님 출장으로", "연기됩니다."는 과목 이름이 아니다.
  if (/[.!?]\s/.test(name) || isLeftover(name.replace(/([가-힣]{2})[은는]$/, '$1').split(/\s+/).at(-1)!)) return '';
  return name.length <= 20 && !/다$|요$|수업|시작|\d\s?분|(?:전|후)(?:까지|에)?(?:\s|$)/.test(name) ? tidy(name.replace(/([가-힣]{2})[은는]$/, '$1')) : '';
}
