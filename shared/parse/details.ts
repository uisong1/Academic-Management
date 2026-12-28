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
  if (/[가-힣](?:에서|에게|께서|한테|에|라고|다고)$/.test(word)) return true;
  if (/(?:평가|국가|작가|전문가|추가|주가|물가|원가|증가|풀이|놀이|길이|높이|깊이|차이)$/.test(word)) return false;
  const m = /([가-힣])([은는이가을를])$/.exec(word);
  if (!m || word.length < 3) return false;
  const closed = (m[1]!.charCodeAt(0) - 0xac00) % 28 > 0;
  return closed === '은이을'.includes(m[2]!);
}

/** 단서까지의 앞말 세 낱말과 뒤따르는 번호를 제목으로 쓴다. */
export function phrase(u: Unit, kind: Kind, d: DateToken): string {
  const cue = nearestCue(u, kind, d);
  if (!cue) return '';
  const head = u.rest
    .slice(Math.max(0, cue.at - 40), cue.at)
    .split(/[\u0001,;:|\t()\[\]!?.]/)
    .at(-1)!
    .replace(TITLE_NOISE, ' ')
    .replace(RE_SCOPE, ' ')
    .split(/\s+/)
    .filter((w) => w && !/까지$|^(?:때문에|오전|오후|저녁|아침|밤|새벽|아|야|까지|에|은|는|이|가|을|를|의|및|이번|본|우리|얘들아|안녕하세요|대신|원래|기존|위|아래|\d{1,2}[.)]?|[-*•·▶■□○●◦※~]+)$/.test(w))
    .reduce<string[]>((kept, w) => (isLeftover(w) ? [] : [...kept.slice(-2), w]), []);
  const tail = /^\s?#?\d{1,2}(?!\d|\.\d|\s?[%점/월일시~장주])(?:차)?/.exec(u.rest.slice(cue.at + cue.word.length))?.[0] ?? '';
  const after = u.rest.slice(cue.at + cue.word.length + tail.length);
  const course = /^\s?\(([가-힣a-z][가-힣a-z ]{1,14}\d?)\)/i.exec(after)?.[1] ?? '';
  return tidy([course, ...head, cue.word.replace(/\s/g, '') + tail].join(' ')).slice(0, 60);
}

/** 목록 줄에서 과목 이름으로 보이는 앞부분 */
export function rowName(u: Unit): string {
  const s = u.rest.slice(0, 200).replace(TITLE_NOISE, ' ').split(/[\u0001:|\t(,/]/).map((x) => x.replace(TITLE_NOISE, ' ').trim());
  const name = s.find((x) => /[가-힣a-z]{2}/i.test(x) && !/^(?:까지|에서|입니다|에\s)/.test(x)) ?? '';
  return name.length <= 20 && !/다$|요$|수업|시작|\d\s?분|(?:전|후)(?:까지|에)?(?:\s|$)/.test(name) ? tidy(name.replace(/([가-힣]{2})[은는]$/, '$1')) : '';
}
