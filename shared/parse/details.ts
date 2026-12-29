import { type Candidate, type Cue, type DateToken, HOLE, type Kind, lowerBound, type Unit } from './types';
import { findCues, nearestCue, OFFICE, RE_PLACE, RE_SCOPE } from './cues';
import { conflicts, type Task, tasksIn } from './owners';
import { isLeftover, isPlain, namesTask, nameWords } from './words';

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

interface NamedScope {
  task: Task;
  scope: string;
}
const sharedCache = new WeakMap<Unit, NamedScope[]>();

/** "퀴즈 3 범위는 5장, 퀴즈 4는 6~7장"처럼 한 단위에 이름마다 적은 범위. 그런 글이 아니면 빈 목록 */
export function namedScopes(u: Unit): NamedScope[] {
  let out = sharedCache.get(u);
  if (!out) sharedCache.set(u, (out = readNamedScopes(u.rest.slice(0, 600))));
  return out;
}

function readNamedScopes(rest: string): NamedScope[] {
  if (!rest.includes('범위')) return [];
  // "시험 범위"의 시험은 이름이 아니라 범위를 꾸미는 말이다.
  const cues = findCues(rest).filter((c) => !c.generic && !(c.word === '시험' && /^\s?범위/.test(rest.slice(c.at + c.word.length)))).slice(0, 20);
  if (cues.length < 2) return [];
  const out: NamedScope[] = [];
  for (const [i, c] of cues.entries()) {
    const part = rest.slice(c.at, cues[i + 1]?.at);
    const task = tasksIn(part)[0];
    const value = /범위\s?[:은는]?\s?(.*)/.exec(part)?.[1] ?? part.replace(/^[^\d\s]+\s?#?\d{0,2}(?:차)?\s?(?:은|는|:)?\s?/, '');
    // 다음 이름에 딸린 과목 이름은 떼어 낸다: "5장, 운영체제 "
    const scope = tidy(value.split(HOLE)[0]!.replace(/[,;/]\s*[^\d,;/]*$/, ''));
    if (!task || !/\d/.test(scope) || out.some((x) => !conflicts(x.task, task))) return [];
    out.push({ task, scope });
  }
  return out;
}

interface Details extends Pick<Candidate, 'place' | 'scope' | 'submitMethod'> {
  /** 이름마다 따로 적힌 범위. 제목이 정해진 뒤에 고른다. */
  named: NamedScope[];
}

/** 제목과 맞는 범위. 이름마다 적힌 범위가 없으면 단위에서 읽은 범위 */
export function scopeFor(found: Details, title: string): string {
  if (found.named.length === 0) return found.scope;
  const task = tasksIn(title).at(-1);
  return (task && found.named.find((x) => !conflicts(x.task, task))?.scope) ?? found.scope;
}

export function details(units: Unit[], kind: Kind): Details {
  let place = '';
  let scope = '';
  let submitMethod = '';
  for (const u of units) {
    // 한 줄에 여러 항목을 적은 글은 " / "나 쉼표 뒤 다른 항목 이름에서 끊는다.
    const cut = (s: string): string => tidy(s.split(/\s\/\s|[,;.]\s?(?=(?:장소|범위|시간|일시|제출|준비물)\s?[:은는])/)[0]!);
    place ||= cut((RE_LABELED.place.exec(u.rest)?.[1] ?? '').replace(/^.*\u0001[\s,/]*/, '')).replace(/^(?:미정|추후|별도).*$/, '');
    if (namedScopes(u).length === 0) scope ||= cut(labelledScope(u));
    if (kind === 'assignment') {
      const value = RE_LABELED.submit.exec(u.rest)?.[1] ?? '';
      if (!value.includes(HOLE)) submitMethod ||= cut(value);
    }
  }
  for (const u of units) {
    if (u.dropped || OFFICE.test(u.text)) continue;
    place ||= RE_PLACE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'exam' && namedScopes(u).length === 0) scope ||= RE_SCOPE.exec(u.rest)?.[0].trim() ?? '';
    if (kind === 'assignment') submitMethod ||= RE_SUBMIT.exec(u.text)?.[1] ?? '';
  }
  return { place, scope: scope.replace(/(까지)까지$/, '$1'), submitMethod, named: units.flatMap(namedScopes).slice(0, 40) };
}

const TITLE_NOISE =
  /(?:강의|과목|학수|수업|강좌)\s?(?:코드|번호)\s?[:#]?\s?[A-Za-z]{0,5}-?\d{3,10}(?:-\d{1,3})?|\[[^\]\n]{0,30}\]|\([^)\n]{0,60}\)|(?:일시|날짜|일자|시험일|기한|기간|시간|장소|안내|공지|일정표?|계획|시간표)(?=[\s:]|$)|^[\s\-*•·▶■□○●◦※✔☆★◆◇#]{1,8}|^\s?\d{1,2}[.)]\s/g;

/** 토큰 바로 뒤에 남은 조사와 잇는말: "4/22에는", "4/27로", "그리고 퀴즈" */
const PARTICLE =
  '(?:으로는?|로는?|에는?|에도|에만|에서는?|까지(?:는|의|인|였던|로|이며|이고)?|부터는?|이고|이며|이라|이었던|였던|이던|인|일|자|날|은|는|이|가|을|를|의|와|과|도|만)';
const RE_GLUED = new RegExp(`\\u0001${PARTICLE}(?=[\\s,./]|$)`, 'g');
const RE_LEADING = new RegExp(`^(?:(?:${PARTICLE}|그리고|단|다만|또한?|하지만|그러나|한편|그대로|예정대로|원래대로|기존대로)\\s+)+`);
const RE_ALONE = new RegExp(`(?<=^|\\s)${PARTICLE}(?=\\s|$)`, 'g');
/** 종류를 말하지 못하는 말만 남은 제목 */
const ONLY_GENERIC = /^(?:제출|마감|기한|최종|지각|추가|시간|일시|날짜|due|deadline|date|\s|\d)*$/i;

/** 조사로 시작하지 않게 다듬는다. "마감", "제출"처럼 이름이 없으면 종류 이름을 쓴다. */
export function cleanTitle(title: string, kind: Kind): string {
  const name = title.replace(RE_LEADING, '').trim();
  return name === '' || ONLY_GENERIC.test(name) ? (kind === 'exam' ? '시험' : '과제') : name;
}

/** 단서 바로 앞의 이름 낱말 셋 */
function leadWords(u: Unit, cue: Cue): string[] {
  const lead = u.rest
    .slice(Math.max(0, cue.at - 40), cue.at)
    .replace(RE_GLUED, HOLE)
    .split(/[\u0001,;:|\t()\[\]!?.]/)
    .at(-1)!
    .replace(TITLE_NOISE, ' ')
    .replace(RE_SCOPE, ' ');
  return nameWords(lead.replace(RE_ALONE, ' '), 3);
}

/** 단서까지의 앞말 세 낱말과 뒤따르는 번호를 제목으로 쓴다. */
export function phrase(u: Unit, kind: Kind, d: DateToken): string {
  const cue = nearestCue(u, kind, d);
  if (!cue) return '';
  const head = leadWords(u, cue);
  const tail = /^\s?#?\d{1,2}(?!\d|\.\d|\s?(?:[%점/월~장주]|일(?!정|시|자)|시(?!험|간)))(?:차)?/.exec(u.rest.slice(cue.at + cue.word.length))?.[0] ?? '';
  const after = u.rest.slice(cue.at + cue.word.length + tail.length);
  const course = /^\s?\(([가-힣a-z][가-힣a-z ]{1,14}\d?)\)/i.exec(after)?.[1] ?? '';
  return tidy([course, ...head, cue.word.replace(/\s/g, '') + tail].join(' ')).slice(0, 60);
}

/** 목록 줄에서 과목 이름으로 보이는 앞부분 */
export function rowName(u: Unit): string {
  return nameOf(rowParts(u.rest.slice(0, 200)).find((x) => /[가-힣a-z]{2}/i.test(x) && !/^(?:까지|에서|입니다|에\s)/.test(x)) ?? '');
}

const rowParts = (rest: string): string[] =>
  rest.replace(RE_GLUED, HOLE).replace(TITLE_NOISE, ' ').split(/[\u0001:|\t(,/]/).map((x) => x.replace(TITLE_NOISE, ' ').trim());

function nameOf(part: string): string {
  const name = part.replace(/[\s.!?~]+$/, '');
  // "교수님 출장으로", "연기됩니다."는 과목 이름이 아니다.
  if (/[.!?]\s/.test(name)) return '';
  const words = name.replace(/([가-힣]{2})[은는]$/, '$1').split(/\s+/);
  if (isLeftover(words.at(-1)!)) return '';
  if (name.length > 20 || /다$|요$|수업|시작|\d\s?분|(?:(?<![사안발고회대실도])전|후)(?:까지|에)?(?:\s|$)/.test(name)) return '';
  // "날짜는", "변경: "만 있으면 남는 이름이 없다.
  const rest = tidy(words.filter((w) => !isPlain(w)).join(' '));
  return ONLY_GENERIC.test(rest) ? '' : rest;
}

/** "과제 안내: 독후감 제출 4/26"에서 과제라는 말 뒤에 따로 적힌 이름 */
export function nameAfterKind(u: Unit): string {
  const due = u.cues.find((c) => c.generic);
  const lead = due && u.dates.length === 1 ? tidy(leadWords(u, due).join(' ')) : '';
  return namesTask(lead) && !/^\d/.test(lead) && findCues(lead).length === 0 ? lead : '';
}

/**
 * 날짜가 든 단위에 스스로 적힌 과제·시험의 이름. "에세이 초안 마감 5/21"의 "에세이 초안".
 * 아는 과제 이름인지는 따지지 않는다. 내는 방법이나 차례만 적혀 있으면 빈 글이다.
 */
export function ownName(u: Unit, kind: Kind, d: DateToken): string {
  const cue = nearestCue(u, kind, d);
  const lead = cue ? tidy(leadWords(u, cue).join(' ')) : '';
  const near = namesTask(lead) ? lead : '';
  // 날짜가 여러 개인 단위의 앞부분은 다른 날짜의 이름일 수 있다.
  if (u.dates.length > 1) {
    if (cue || near !== '') return near;
    const before = u.dates[lowerBound(u.dates, d.start) - 1];
    const from = before ? (before.to ?? before).end - u.at : 0;
    return rowParts(u.rest.slice(Math.max(from, d.start - u.at - 60), d.start - u.at)).map(nameOf).find(namesTask) ?? '';
  }
  const row = rowName(u);
  if (namesTask(row)) return near === '' || row.includes(near) || near.includes(row) ? row : `${row} ${near}`;
  if (near !== '') return near;
  // "마감: 에세이 5/3"
  const until = cue ? Math.min(200, Math.max(0, d.start - u.at)) : 200;
  return rowParts(u.rest.slice(0, until)).map(nameOf).find(namesTask) ?? '';
}
