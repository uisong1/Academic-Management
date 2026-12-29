import { addDays, weekday } from '../kst';
import { type Candidate, type DateToken, DAYS, type Kind, MSG, type TimeToken, type Unit, lowerBound, within } from './types';
import {
  APPROX_AFTER, ARRIVAL, CHANGED_LINE, COURTESY, DATE_LABEL, DETAIL_LABEL, findCues, foreignThing, HARMLESS_CHANGE, kindsOf,
  LEFT_CLOCK, namedThing, LEFT_NUMBER, LEFT_TIME, nearestAcross, nearestKind, NOT_EVENT, NOT_EVENT_WORDS, NOT_LEFTOVER, oddNext, OFFICE, OTHER_EVENT, PAPERWORK,
  RE_PLACE, RE_SCOPE, SHARED, spotsOf, SUSPICIOUS, UNSURE, UNSURE_DOC, WEAK_EXAM, WEAK_WORK,
} from './cues';
import { NEW_AFTER } from './owners';
import { readDoc } from './units';
import { askedDates, cancelledKinds, ownDates, titleOwnsDate, withoutAsides } from './topics';
import { cleanTitle, details, nameAfterKind, namedScopes, ownName, phrase, rowName, scopeFor } from './details';
import { namesTask, ORDINAL } from './words';
import { type LeftOut, leftOut, skippedLines } from './skipped';
import { FILLER, finish, type Item } from './merge';

type Flag = (when: unknown, message: string) => void;

/** 문장이나 묶음 하나. 날짜마다 다시 훑지 않도록 만들 때 한 번만 센다. */
interface Group {
  units: Unit[];
  dates: number;
  times: TimeToken[];
  kinds: Set<Kind>;
  /** 마감·제출 말고 시험, 과제처럼 분명한 단서가 있는가 */
  clear: boolean;
}

interface Scan {
  today: string;
  /** 글에 적힌 연도 */
  years: number[];
  changed: boolean;
  /** 빼지 않은 단위들 */
  active: Unit[];
  /** 글에 날짜가 하나뿐인가 */
  single: boolean;
  whole: Group;
  blocks: Map<number, Group>;
  sentences: Map<number, Group>;
  lines: Map<number, Unit[]>;
  /** 쓰지 않은 요일 */
  spareDays: Map<number, number[]>;
  docChecks: string[];
  /** 글 어딘가에 없거나 취소됐다고 적힌 종류 */
  cancelled: Set<Kind>;
  /** 날짜 없는 줄의 시각. 어느 일정 것인지 모른다. */
  stray: Set<Unit>;
  docStray: TimeToken[];
  docStrayUnits: number;
  blockStray: Map<number, Unit[]>;
  /** "모두 오후 6시"처럼 다른 묶음의 일정에도 걸릴 수 있는 시각이 있는가 */
  sharedTime: boolean;
  trailingTitle: boolean;
  dateFirst: Set<number>;
  tabular: boolean;
}

/** 위에서 아래로 읽으며 기억하는 것 */
interface Trail {
  heading: Unit | null;
  headingBlocks: Set<Kind>;
  headingBlock: number;
  ownBetween: boolean;
  last: { date: string | null; kind: Kind; unit: Unit } | null;
  datedBlock: number;
  since: Unit[];
}

const isTitle = (u: Unit | undefined): u is Unit => !!u && u.dates.length === 0 && u.cues.length > 0 && !DETAIL_LABEL.test(u.text);

function groupBy(units: Unit[], key: (u: Unit) => number): Map<number, Group> {
  const lists = new Map<number, Unit[]>();
  for (const u of units) {
    const list = lists.get(key(u));
    if (list) list.push(u);
    else lists.set(key(u), [u]);
  }
  return new Map([...lists].map(([k, us]) => [k, group(us)]));
}

function group(units: Unit[]): Group {
  return {
    units,
    dates: units.reduce((n, u) => n + u.dates.length, 0),
    times: units.flatMap((u) => u.times),
    kinds: new Set(units.flatMap((u) => u.cues.map((c) => c.kind))),
    clear: units.some((u) => u.cues.some((c) => !c.generic)),
  };
}

export interface Reading {
  items: Candidate[];
  /** 날짜는 읽었지만 시험이나 마감이 아니라고 본 줄. 원문 그대로, 나온 순서대로, 겹치지 않게 담는다. */
  skipped: string[];
}

export const parseNotice = (text: string, today: string): Candidate[] => readNotice(text, today).items;

export function readNotice(text: string, today: string): Reading {
  const left: LeftOut[] = [];
  const scan = survey(text, today, left);
  return { items: scan === null ? [] : collect(scan), skipped: skippedLines(text, left) };
}

function collect(scan: Scan): Candidate[] {
  // 날짜마다 후보를 만든다. 위에서 아래로 가며 가장 가까운 제목을 기억한다.
  const items: Item[] = [];
  const trail: Trail = { heading: null, headingBlocks: new Set(), headingBlock: -1, ownBetween: false, last: null, datedBlock: -1, since: [] };
  scan.active.forEach((u, index) => {
    if (u.dates.length === 0) {
      remember(trail, u);
      return;
    }
    const facts = readUnit(scan, trail, u, index);
    u.dates.forEach((_, i) => items.push(readDate(scan, trail, facts, i)));
    if (facts.ownCues.length > 0) {
      trail.ownBetween = true;
      const it = items.at(-1)!;
      trail.last = { date: it.date, kind: it.kind, unit: u };
    }
    trail.datedBlock = u.block;
    trail.since = [];
  });
  return finish(items);
}

// ── 글 전체를 한 번 훑기 ──────────────────────────────────────────────

function survey(text: string, today: string, left: LeftOut[]): Scan | null {
  const years = new Set<number>();
  let schoolYear: number | null = null;
  for (const m of text.matchAll(/(?<!\d)(20\d{2})\s?(학년도|년\s?\d\s?학기|-\d\s?학기|년)?/g)) {
    if (!m[2]) continue;
    years.add(Number(m[1]));
    if (m[2] !== '년' && schoolYear === null) schoolYear = Number(m[1]);
  }

  const clock = { today, schoolYear };
  let { units, changed, removed } = readDoc(text, clock, false);
  // 바뀌기 전 날짜를 빼고 나니 남는 날짜가 없으면, 일정을 잃지 않도록 다시 넣고 확인을 받는다.
  if (!units.some((u) => u.dates.some((d) => !d.weak))) {
    const again = readDoc(text, clock, true);
    if (again.units.some((u) => u.dates.some((d) => !d.weak))) {
      units = again.units;
      removed = again.removed;
      changed = true;
    }
  }
  left.push(...removed);
  if (!units.some((u) => u.dates.length > 0)) return null;

  const read = units.filter((u) => u.dates.length > 0).map((u) => ({ u, dates: u.dates }));
  const spareDays = dropDates(units);
  left.push(...leftOut(read));
  const active = units.filter((u) => !u.dropped);
  const whole = group(active);
  if (whole.dates === 0) return null;
  const single = whole.dates === 1;
  const lines = new Map<number, Unit[]>();
  for (const u of units) {
    const same = lines.get(u.line);
    if (!same) lines.set(u.line, [u]);
    else if (same.length < 50) same.push(u);
  }
  const blocks = groupBy(active, (u) => u.block);

  // 글 전체에 걸리는 말
  const docChecks: string[] = [];
  if (changed) docChecks.push(MSG.changed);
  const cancelled = new Set<Kind>();
  for (const u of units) for (const k of cancelledKinds(u.rest, true)) cancelled.add(k);
  if (units.some((u) => UNSURE_DOC.test(u.rest.replace(COURTESY, ' ')))) docChecks.push(MSG.unsure);

  // 날짜 없는 줄의 시각이 어느 일정 것인지 모르면 모든 일정에 표시한다.
  const strayUnits = single ? [] : active.filter((u) => u.dates.length === 0 && !OFFICE.test(u.text) && (u.times.length > 0 || LEFT_TIME.test(u.rest)));
  const docStray = strayUnits.filter((u) => blocks.get(u.block)!.dates === 0);
  const blockStray = new Map<number, Unit[]>();
  for (const u of strayUnits) {
    if (blocks.get(u.block)!.dates !== 0) blockStray.set(u.block, [...(blockStray.get(u.block) ?? []).slice(-20), u]);
  }

  // "날짜 / 제목 / 날짜 / 제목"인지 "제목 / 날짜 / 제목 / 날짜"인지는 마지막 날짜 뒤에 제목이 있는지로 가린다.
  const lastDated = active.reduce((n, u, i) => (u.dates.length > 0 ? i : n), -1);
  const dateFirst = new Set<number>();
  for (const [k, { units: us }] of blocks) {
    const first = us.findIndex((u) => u.dates.length > 0);
    if (first >= 0 && us[first]!.cues.length === 0 && isTitle(us[first + 1]) && !us.slice(0, first).some(isTitle)) dateFirst.add(k);
  }
  return {
    today, years: [...years], changed, active, single, whole, blocks, lines, spareDays, docChecks, cancelled, blockStray, sharedTime: strayUnits.some((u) => SHARED.test(u.text)), dateFirst,
    sentences: groupBy(active, (u) => u.sentence),
    stray: new Set(strayUnits),
    docStray: docStray.flatMap((u) => u.times),
    docStrayUnits: docStray.length,
    trailingTitle: !single && active[lastDated]!.cues.length === 0 && active.slice(lastDated + 1).some(isTitle),
    tabular: active.some((u) => u.dates.length === 0 && /[\t|]/.test(u.text) && /주차|시작일|(?<![가-힣])주(?=\s?[\t|])/.test(u.text)),
  };
}

/** 시험도 마감도 아닌 날짜를 뺀다. 쓰지 않은 요일은 날짜와 맞는지 나중에 견주도록 문장별로 돌려준다. */
function dropDates(units: Unit[]): Map<number, number[]> {
  const docCues = units.some((u) => u.cues.length > 0);
  for (const u of units) {
    if (u.dates.length === 0) continue;
    const without = u.rest.replace(NOT_EVENT, ' ');
    const cues = findCues(without);
    if (cues.length === 0 && (without !== u.rest || NOT_EVENT_WORDS.test(u.rest))) {
      u.dates = askedDates(u);
      if (u.dates.length === 0) u.dropped = true;
      continue;
    }
    u.dates = ownDates(u);
    if (u.dates.length === 0) u.dropped = true;
  }
  const strong = units.reduce((n, u) => n + (u.dropped ? 0 : u.dates.filter((d) => !d.weak && !d.today).length), 0);
  const spareDays = new Map<number, number[]>();
  for (const u of units) {
    if (u.dropped || u.dates.length === 0) continue;
    const firm = u.dates.some((d) => !d.weak);
    // "이번 주 과제는 없습니다"는 읽을 날짜가 없는 말이다.
    const nothing = strong > 0 && !firm && cancelledKinds(u.rest, true).size > 0;
    const spare: number[] = [];
    u.dates = u.dates.filter((d) => {
      const keep = wanted(d);
      if (!keep) spare.push(...d.weekdays);
      return keep;
    });
    if (spare.length > 0) spareDays.set(u.sentence, [...(spareDays.get(u.sentence) ?? []).slice(-20), ...spare]);

    function wanted(d: DateToken): boolean {
      const rest = u.text.slice(d.end - u.at, d.end - u.at + 8);
      if (/^\s?(?:[이가]\s?)?(?:말고|아니)/.test(rest) && strong > 1) return false;
      if (d.weak) return !firm && !(nothing && d.date === null) && (u.cues.length > 0 || (strong === 0 && docCues));
      if (d.today) return u.cues.length > 0 || (strong === 0 && docCues);
      return true;
    }
  }
  return spareDays;
}

function remember(trail: Trail, u: Unit): void {
  if (!isTitle(u)) {
    if (trail.since.length < 30) trail.since.push(u);
    return;
  }
  // "과제 3 / 제출 마감일시 / 날짜"에서는 "과제 3"을 제목으로 남긴다.
  const label = u.cues.every((c) => c.generic) && trail.heading !== null && !trail.ownBetween;
  if (u.block !== trail.headingBlock && !label) trail.headingBlocks = new Set();
  if (!label) trail.heading = u;
  trail.headingBlock = u.block;
  trail.ownBetween = false;
  trail.datedBlock = -1;
  trail.since = [];
  for (const k of kindsOf(u.cues)) trail.headingBlocks.add(k);
}

// ── 날짜가 있는 단위 ──────────────────────────────────────────────────

/** 단위마다 한 번만 살피면 되는 것. 한 단위에 날짜가 많아도 다시 계산하지 않는다. */
interface UnitFacts {
  u: Unit;
  index: number;
  own: string;
  ownCues: Unit['cues'];
  ownKinds: Set<Kind>;
  /** 해가 없는 말을 뺀 글에서 숫자 찌꺼기를 찾을 때 쓴다. */
  bareText: string;
  checks: string[];
  sentence: Group;
  /** 종류와 시각을 함께 찾아볼 범위 */
  context: Group;
  /** 한 문장에 날짜가 여러 개인가 */
  multi: boolean;
  dependent: boolean;
  namedOnLine: boolean;
  starts: boolean;
  weekly: boolean;
  /** 이 줄에 바뀌었다는 표시가 있는가 */
  changed: boolean;
  arrival: boolean;
  otherEvent: boolean;
  /** "도서 반납 마감"처럼 마감 앞에 모르는 말이 있는가 */
  foreignDue: boolean;
  /** 시험·과제라는 말 없이 내라고 한 것의 이름. "공결 서류" */
  foreign: string;
  /** 위에 "휴학원서 안내"처럼 서류 이름이 있는가 */
  paperAbove: boolean;
  /** 시험·과제라는 말이 없는 단위에서 제목으로 쓸, 내라고 한 것의 이름 */
  thing: string;
  /** 마감이라는 말뿐이고 제출이나 결과물을 뜻하는 말이 없는가 */
  vagueDue: boolean;
  /** 날짜, 시각, 장소와 흔한 말을 빼고도 남는 말이 있는가 */
  wordy: boolean;
  /** 분명한 단서가 없을 때 짐작한 종류 */
  guess: Kind;
  mentioned: number[];
  detailsOf: (kind: Kind) => ReturnType<typeof details>;
}

function memo<K, V>(make: (key: K) => V): (key: K) => V {
  const seen = new Map<K, V>();
  return (key) => {
    if (!seen.has(key)) seen.set(key, make(key));
    return seen.get(key)!;
  };
}

function readUnit(scan: Scan, trail: Trail, u: Unit, index: number): UnitFacts {
  const { active, single } = scan;
  const sentence = scan.sentences.get(u.sentence)!;
  const block = scan.blocks.get(u.block)!;
  const multi = !single && sentence.dates > 1;
  const own = u.rest.replace(COURTESY, ' ');
  const said = withoutAsides(own.replace(HARMLESS_CHANGE, ' '));
  const bareText = said.replace(NOT_LEFTOVER, ' ').replace(RE_SCOPE, ' ').replace(RE_PLACE, ' ');
  const ownCues = findCues(own);

  const checks: string[] = [];
  if (LEFT_TIME.test(u.rest) || LEFT_NUMBER.test(bareText)) checks.push(MSG.leftover);
  if (SUSPICIOUS.test(said.replace(/안내(?=\s*[:\u0001(]|\s*$)/g, ' '))) checks.push(MSG.notEvent);
  if (cancelledKinds(said, false).size > 0) checks.push(MSG.cancelled);
  if (UNSURE.test(said)) checks.push(MSG.unsure);
  if (CHANGED_LINE.test(said)) checks.push(MSG.changed);
  if (/전날|다음\s?날|당일\s?전|전까지|이후|이전/.test(said)) checks.push(MSG.relation);

  const scopeUnits = [u];
  if (single) scopeUnits.push(...active.filter((x) => x !== u));
  else {
    if (!multi && block.dates === 1) scopeUnits.push(...block.units.filter((x) => x !== u));
    scopeUnits.push(...followers(active, index));
  }
  const above = single ? active.slice(Math.max(0, index - 30), index) : trail.since;
  const due = ownCues.find((c) => c.word === '마감');
  const beforeDue = due ? own.slice(Math.max(0, due.at - 20), due.at) : '';
  return {
    u, index, own, ownCues, bareText, checks, sentence, multi,
    ownKinds: kindsOf(ownCues),
    context: single ? scan.whole : block.dates === 1 ? block : sentence,
    dependent: multi && sentence.units.some((x) => x.dates.length > 0 && x.cues.length === 0),
    namedOnLine: scan.lines.get(u.line)!.some((x) => !x.dropped && x.cues.some((c) => !c.generic)),
    starts: /시작/.test(said),
    changed: CHANGED_LINE.test(own),
    weekly: /주차|\d\s?주(?![가-힣])/.test(own),
    arrival: ARRIVAL.test(said.replace(NOT_EVENT, ' ')),
    otherEvent: OTHER_EVENT.test(own) || above.some((x) => x.rest.length <= 40 && OTHER_EVENT.test(x.rest)),
    foreignDue: /[가-힣]{2}\s?$/.test(beforeDue) && !WEAK_WORK.test(beforeDue) && !/(?:제출|최종|온라인|기한|이번|최대|자동)\s?$/.test(beforeDue),
    foreign: ownCues.length > 0 && ownCues.every((c) => c.generic) ? foreignThing(own) : '',
    paperAbove: above.some((x) => PAPERWORK.test(x.rest.slice(0, 200))),
    thing: ownCues.length === 0 ? (/[을를]\s?\u0001/.test(own) ? foreignThing(own) : '') : ownCues.every((c) => c.generic) ? namedThing(own) : '',
    vagueDue: !ownCues.some((c) => c.word === '제출') && !WEAK_WORK.test(own.replace(/까지/g, '')),
    wordy: own.replace(RE_PLACE, '').replace(FILLER, '') !== '',
    guess: guessKind(own) ?? guessKind(above.map((x) => x.rest).join(' ').slice(0, 500)) ?? (PAPERWORK.test(own) || /접수|신청|모집/.test(own) ? 'assignment' : 'exam'),
    mentioned: [...new Set([...said.matchAll(/\(([일월화수목금토])\)/g)].map((m) => DAYS.indexOf(m[1]!)))],
    detailsOf: memo((kind) => details(scopeUnits, kind)),
  };
}

/** 날짜가 없는 다음 단위들. 새 제목이 나오면 멈춘다. */
function followers(units: Unit[], index: number): Unit[] {
  const out: Unit[] = [];
  for (let i = index + 1; i < units.length && out.length < 12; i++) {
    const u = units[i]!;
    if (u.dates.length > 0) break;
    if (u.cues.length > 0 && !DETAIL_LABEL.test(u.text) && namedScopes(u).length === 0 && u.line !== units[index]!.line) break;
    out.push(u);
  }
  return out;
}

/** 제목으로 쓴 단위에 다른 일을 뜻하는 말이 있는지. 날짜마다 다시 묻지 않도록 기억한다. */
interface TitleFacts {
  suspicious: boolean;
  otherEvent: boolean;
  unsure: boolean;
  /** 서류 이름이 있는가 */
  paper: boolean;
  odd: Record<Kind, boolean>;
}
const titleCache = new WeakMap<Unit, TitleFacts>();
function titleFacts(u: Unit): TitleFacts {
  let facts = titleCache.get(u);
  if (!facts) {
    const said = u.rest.replace(COURTESY, ' ');
    const title = said.replace(/안내|공지/g, '');
    facts = {
      suspicious: SUSPICIOUS.test(withoutAsides(title)),
      otherEvent: OTHER_EVENT.test(title),
      unsure: UNSURE.test(title),
      paper: PAPERWORK.test(said),
      odd: { exam: oddNext(said, 'exam'), assignment: oddNext(said, 'assignment') },
    };
    titleCache.set(u, facts);
  }
  return facts;
}

// ── 날짜 하나를 후보로 ────────────────────────────────────────────────

function readDate(scan: Scan, trail: Trail, f: UnitFacts, i: number): Item {
  const d = f.u.dates[i]!;
  const checks: string[] = [...d.issues];
  const flag: Flag = (when, message) => {
    if (when) checks.push(message);
  };
  flag(f.u.dates.length > 1 || f.dependent, MSG.mixed);
  const { kind, titleUnit } = pickKind(scan, trail, f, d, flag);
  const { date, period } = pickDate(scan, f, d, kind, flag);
  const time = pickTime(scan, f, i, kind, date, flag);

  flag(period && /^\s?\)?\s?중(?!간)/.test(afterDate(f.u, d)), MSG.mixed);
  flag(kind === 'assignment' && f.starts, MSG.start);
  flag(date !== null && f.mentioned.some((w) => w !== weekday(date)), MSG.dayOfWeek);
  flag(date !== null && scan.spareDays.get(f.u.sentence)?.some((w) => w !== weekday(date)), MSG.dayOfWeek);
  checks.push(...f.checks, ...scan.docChecks);
  flag(scan.cancelled.has(kind), MSG.cancelled);
  flag(date === null && checks.length === 0, MSG.noDate);

  const { title, generic, from, lenders } = pickTitle(scan, trail, f, d, kind, titleUnit, flag);
  const more = f.detailsOf(kind);
  return { kind, title, date, time, place: more.place, scope: scopeFor(more, title), submitMethod: more.submitMethod, checks, unit: f.u, generic, lenders, parent: from !== f.u && /\d$/.test(title) ? from : null };
}

const afterDate = (u: Unit, d: DateToken): string => {
  const end = (d.to ?? d).end - u.at;
  return u.rest.slice(end, end + 16).replace(/^\u0001+/, '');
};

/** 시험인지 과제인지와, 그렇게 읽은 근거가 있는 단위 */
function pickKind(scan: Scan, trail: Trail, f: UnitFacts, d: DateToken, flag: Flag): { kind: Kind; titleUnit: Unit } {
  const found = f.ownCues.length > 0 ? kindFromOwn(trail, f, d, flag) : kindFromAround(scan, trail, f, d, flag);
  if (f.ownCues.length === 0) flag(f.otherEvent, MSG.notEvent);
  flag(found.titleUnit !== f.u && !titleOwnsDate(found.titleUnit, DATE_LABEL.test(f.u.rest)), MSG.notEvent);
  flag(d.date === scan.today && (f.ownCues.length === 0 || !scan.single), MSG.today);
  const paper = f.paperAbove || titleFacts(f.u).paper || titleFacts(found.titleUnit).paper;
  flag(paper && noMain(f.u) && noMain(found.titleUnit), MSG.noKind);
  flag(titleFacts(f.ownCues.length > 0 ? f.u : found.titleUnit).odd[found.kind], MSG.notEvent);
  return found;
}



function memoUnit<K extends object, V>(make: (key: K) => V): (key: K) => V {
  const seen = new WeakMap<K, V>();
  return (key) => {
    let v = seen.get(key);
    if (v === undefined) seen.set(key, (v = make(key)));
    return v;
  };
}
const spots = memoUnit((u: Unit) => spotsOf([u]));
const sentenceSpots = memoUnit((units: Unit[]) => spotsOf(units));

/** 날짜가 있는 단위에 단서가 함께 있을 때 */
function kindFromOwn(trail: Trail, f: UnitFacts, d: DateToken, flag: Flag): { kind: Kind; titleUnit: Unit } {
  const { u, ownCues, context } = f;
  const kind = nearestKind(spots(u), d, u.dates.length > 1) ?? 'assignment';
  flag(f.ownKinds.size > 1, MSG.bothKinds);
  if (ownCues.some((c) => !c.generic)) return { kind, titleUnit: u };
  // "퀴즈 2 / 마감: 10/25"처럼 제목이 시험이면 시험의 마감이다.
  const parent = trail.heading;
  const clear = parent && !trail.ownBetween ? parent.cues.filter((c) => !c.generic) : [];
  flag(clear.some((c) => c.kind === 'exam') || context.kinds.size > 1, MSG.bothKinds);
  // "도서 반납 마감"처럼 마감이라는 말만으로는 과제인지 알 수 없다.
  flag(clear.length === 0 && (f.foreignDue || f.foreign !== '' || (f.vagueDue && !context.clear && !f.namedOnLine)), MSG.noKind);
  if (clear.length === 0 || !parent) return { kind, titleUnit: u };
  return { kind: kindsOf(clear).size === 1 ? clear[0]!.kind : kind, titleUnit: parent };
}

/** 날짜만 있는 단위의 종류를 같은 문장, 위의 제목, 아래의 제목에서 차례로 찾는다. */
function kindFromAround(scan: Scan, trail: Trail, f: UnitFacts, d: DateToken, flag: Flag): { kind: Kind; titleUnit: Unit } {
  const { u, index, own, context, sentence, multi } = f;
  const { active, single, blocks, dateFirst } = scan;
  const { heading: parent, ownBetween, last } = trail;
  const near = sentence.units.length > 1 ? nearestKind(sentenceSpots(sentence.units), d) : null;
  // 날짜 다음에 장소가 오고 그다음에 제목이 오기도 한다.
  const next = active.slice(index + 1, index + 4).find((x) => x.dates.length > 0 || isTitle(x));
  const inContext = (x: Unit): boolean => context === scan.whole || (context === sentence ? x.sentence === u.sentence : x.block === u.block);
  const below = isTitle(next) && next.block === u.block && (inContext(next) || dateFirst.has(u.block)) ? next : null;

  if (last !== null && last.date === d.date && d.date !== null && !multi && last.unit.dates.length === 1 && (parent === null || ownBetween)) {
    // "중간고사(10/20)" 아래에 "일시: 10월 20일 …"로 다시 적은 경우
    flag(context.kinds.size > 0 && !context.kinds.has(last.kind), MSG.bothKinds);
    flag(f.wordy || RE_PLACE.test(own.slice(0, 500)), MSG.noKind);
    return { kind: last.kind, titleUnit: last.unit };
  }
  if (near === 'assignment' && guessKind(own) === 'exam') {
    // "중간 4/27로 밀렸대, 과제는 …"의 중간은 옆에 있는 과제와 다른 일정이다.
    flag(true, MSG.noKind);
    return { kind: 'exam', titleUnit: u };
  }
  if (near !== null) {
    const titleUnit = sentence.units.find((x) => x.cues.some((c) => c.kind === near))!;
    flag(multi || context.kinds.size > 1, MSG.noKind);
    flag(titleFacts(titleUnit).suspicious, MSG.notEvent);
    return { kind: near, titleUnit };
  }
  if (parent !== null && !(below !== null && dateFirst.has(u.block))) {
    const usable = !ownBetween && (single || context.kinds.size > 0 || trail.datedBlock === -1 || trail.datedBlock === u.block);
    const main = spots(parent).main.at(-1) ?? spots(parent).all.at(-1)!;
    const facts = titleFacts(parent);
    flag(kindsOf(parent.cues).size > 1 || trail.headingBlocks.size > 1 || context.kinds.size > 1, MSG.bothKinds);
    flag(!usable, MSG.noKind);
    flag(scan.trailingTitle, MSG.mixed);
    flag(facts.suspicious || facts.otherEvent || facts.unsure, MSG.notEvent);
    flag(parent.rest.length > 60, MSG.noKind);
    return { kind: main.cue.kind, titleUnit: parent };
  }
  if (below !== null) {
    const facts = titleFacts(below);
    flag(context.kinds.size > 1, MSG.bothKinds);
    flag(!single && blocks.get(u.block)!.dates !== 1, MSG.mixed);
    flag(f.wordy || facts.suspicious || facts.otherEvent, MSG.noKind);
    return { kind: nearestKind(spots(below), d)!, titleUnit: below };
  }
  flag(true, MSG.noKind);
  const seen = context.kinds.size > 0 ? nearestAcross(context.units, d) : null;
  if (last !== null && seen === null) return { kind: last.kind, titleUnit: last.unit };
  return { kind: seen ?? f.guess, titleUnit: u };
}

const guessKind = (s: string): Kind | null => (WEAK_EXAM.test(s) ? 'exam' : WEAK_WORK.test(s) ? 'assignment' : null);

/** 기간이면 시험은 첫날, 과제는 끝나는 날을 고르고, 날짜 앞뒤 말이 뜻을 바꾸는지 본다. */
function pickDate(scan: Scan, f: UnitFacts, d: DateToken, kind: Kind, flag: Flag): { date: string | null; period: boolean } {
  let date = d.date;
  const period = d.to !== undefined && d.to.date !== d.date;
  if (period && kind === 'assignment') date = d.to!.date;
  flag(period && kind === 'exam', MSG.examRange);
  flag((f.weekly || scan.tabular) && (period || d.weekdays.length === 0), MSG.week);
  if (date !== null && d.year === null) {
    const y = Number(date.slice(0, 4));
    const jan = Number(date.slice(5, 7)) <= 2;
    flag(scan.years.some((x) => x !== y && !(jan && x === y - 1)), MSG.otherYear);
  }
  const tail = afterDate(f.u, d);
  flag(/^\s?\)?\s?부터/.test(tail), MSG.start);
  flag(/^\s?\)?\s?주(?:간|에|\s|$)/.test(tail), MSG.week);
  if (/^\s?의?\s?(?:전날|하루\s?전)/.test(tail) && date !== null) {
    date = addDays(date, -1);
    flag(true, MSG.relation);
  }
  flag(/^\s?(?:전|이전|이후|후|다음\s?날|쯤|경|정도|즈음)(?![가-힣]*고사)/.test(tail), MSG.relation);
  flag(kind === 'exam' && /^\s?까지/.test(tail), MSG.relation);
  return { date, period };
}

interface Found {
  t: TimeToken;
  from: Unit;
}

/** 이 날짜의 시각을 같은 단위, 같은 문장, 날짜 없는 줄에서 차례로 찾는다. */
function pickTime(scan: Scan, f: UnitFacts, i: number, kind: Kind, date: string | null, flag: Flag): string | null {
  const { u, sentence, multi } = f;
  const d = u.dates[i]!;
  const crowded = u.dates.length > 1;
  let mine = u.times;
  if (crowded) {
    const after = within(u.times, d.start, u.dates[i + 1]?.start ?? Infinity);
    mine = after.length > 0 ? after : u.times.length === 1 ? u.times : [];
  }
  let picked: TimeToken | null = null;
  if (mine.length === 0 && multi && sentence.times.length > 0) {
    // 같은 문장에 시각이 따로 있으면 이 일정의 시각일 수 있다.
    flag(true, MSG.sharedTime);
    if (sentence.times.length === 1 && ((f.dependent && f.ownCues.every((c) => c.generic)) || SHARED.test(u.text + sentence.units.at(-1)!.text))) picked = sentence.times[0]!;
  }
  const pool: Found[] = mine.map((t) => ({ t, from: u }));
  if (!multi) pool.push(...timesAround(f, date, flag));
  const follow = scan.active[f.index + 1];
  if (multi && !crowded && follow && follow.sentence === u.sentence && follow.dates.length === 0 && follow.times.length > 0) {
    flag(true, MSG.sharedTime);
    if (pool.length === 0) picked = follow.times[0]!;
  }
  flag(pool.length === 0 && LEFT_CLOCK.test(f.bareText), MSG.leftover);
  const several = new Set(pool.map((p) => `${p.t.value}/${p.t.issues.length > 0}`)).size > 1;
  if (pool.length > 0) picked = choose(scan, f, d, kind, pool, flag);
  flag(pool.length > 0 && f.arrival, MSG.arrival);
  if (!scan.single) {
    picked ??= strayTime(scan, u, follow);
    flag((scan.blocks.get(u.block)!.dates > 1 && scan.blockStray.has(u.block)) || scan.docStrayUnits > 0, MSG.sharedTime);
  }
  if (picked === null) {
    flag(several, MSG.manyTimes);
    flag(scan.sharedTime, MSG.sharedTime);
    return null;
  }

  let t = picked;
  if (kind === 'assignment' && t.to) {
    // 날짜가 기간이면 물결표 뒤 시각, 같은 날이면 제출 시간의 끝이 마감이다.
    for (const message of [MSG.timeRange, ...t.to.issues]) flag(true, message);
    if (t.to.value !== null) t = t.to;
  }
  let expected = false;
  if (d.to) {
    const split = lowerBound(u.times, d.to.start);
    const late = u.times.length - split;
    if (kind === 'assignment') {
      if (late > 0) t = u.times[split]!;
      flag(late !== 1 || split > 1, MSG.manyTimes);
      // 기간의 앞뒤 시각은 서로 다른 것이 당연하다.
      expected = late === 1 && split <= 1 && pool.every((p) => p.from === u);
    } else if (split > 0) t = u.times[0]!;
  }
  flag(several && !expected, MSG.manyTimes);
  for (const message of t.issues) flag(true, message);
  flag(kind === 'assignment' && t.bareHour !== null && t.bareHour >= 11, MSG.ampm);
  return t.value;
}

/** 날짜가 하나뿐인 범위에서 날짜 없는 단위의 시각을 모은다. */
function timesAround(f: UnitFacts, date: string | null, flag: Flag): Found[] {
  const out: Found[] = [];
  for (const x of f.context.units) {
    if (x === f.u || x.dates.length > 0 || OFFICE.test(x.text)) continue;
    for (const t of x.times) out.push({ t, from: x });
    flag(LEFT_TIME.test(x.rest) || (/시간|시각|일시/.test(x.rest) && LEFT_CLOCK.test(x.rest)), MSG.leftover);
    const days = [...x.rest.matchAll(/([일월화수목금토])(?:요일|욜)/g)].map((m) => DAYS.indexOf(m[1]!));
    flag(date !== null && days.some((w) => w !== weekday(date)) && (x.times.length > 0 || DATE_LABEL.test(x.rest)), MSG.dayOfWeek);
  }
  return out;
}

function choose(scan: Scan, f: UnitFacts, d: DateToken, kind: Kind, pool: Found[], flag: Flag): TimeToken | null {
  const { u } = f;
  const textAfter = (p: Found, s: string, n: number): string => s.slice(p.t.end - p.from.at, p.t.end - p.from.at + n);
  const textBefore = (p: Found, s: string, n: number): string => s.slice(Math.max(0, p.t.start - p.from.at - n), p.t.start - p.from.at);
  const moved = pool.find((p) => NEW_AFTER.test(textAfter(p, p.from.text, 8)) || /(?:→|⇒|->|=>)\s?$/.test(textBefore(p, p.from.text, 4)));
  const chosen =
    ((scan.changed || f.changed) && moved) ||
    pool.find((p) => p.from === u && p.t.start >= d.start) ||
    pool.find((p) => p.from === u) ||
    pool[0]!;
  let picked: TimeToken | null = chosen.t;
  if (chosen.from !== u) {
    const s = chosen.from.rest;
    const labelled = DETAIL_LABEL.test(chosen.from.text) || chosen.from.cues.length > 0 || /시작|진행|실시|일시|시간|시각/.test(s) || s.replace(FILLER, '') === '';
    flag(ARRIVAL.test(s) || !labelled, MSG.arrival);
    if (ARRIVAL.test(s) && !/시작/.test(s)) picked = null;
  }
  for (const p of pool) {
    const after = textAfter(p, p.from.rest, 10);
    flag(APPROX_AFTER.test(after) && !/^\s?(?:전|후)[가-힣]*고사/.test(after), MSG.approx);
    flag(/^\s?[.:;]?\s?\d{2}(?!\d|\s?(?:장|호|층|점|%|문|명|번|분|쪽|페이지|주|학점|개|강))/.test(after), MSG.badTime);
    flag(kind === 'assignment' && /^\s?부터/.test(after) && !(d.to && p.from === u && p.t.start < d.to.start), MSG.start);
    flag(kind === 'exam' && p.from === u && /~\s?$/.test(textBefore(p, p.from.rest, 3)), MSG.arrival);
  }
  return picked;
}

/** 묶음이나 글 전체에 따로 적힌 시각이 하나뿐이거나 바로 다음 줄에 있으면 빌려 온다. */
function strayTime(scan: Scan, u: Unit, following: Unit | undefined): TimeToken | null {
  if (following && scan.stray.has(following) && following.times.length > 0) {
    const inBlock = scan.blocks.get(following.block)!.dates !== 0;
    if (!inBlock || scan.blockStray.get(u.block)?.includes(following)) return following.times[0]!;
  }
  const near = (scan.blockStray.get(u.block) ?? []).flatMap((x) => x.times);
  return near.length + scan.docStray.length === 1 ? (near[0] ?? scan.docStray[0]!) : null;
}

const PLAIN_NAME = /^(?:중간고사|기말고사|시험|퀴즈|과제|숙제|레포트|리포트|보고서)/;
const noMain = (u: Unit): boolean => spots(u).main.length === 0;

/** 제목으로 쓸 말과 그 말이 적힌 단위. 표시는 다듬은 제목이 아니라 이것을 보고 붙인다. */
interface Named {
  text: string;
  by: readonly Unit[];
}
const name = (text: string, ...by: Unit[]): Named => ({ text, by });
/** 종류 말고는 아무것도 적지 않은 제목. "중간고사: 자료구조 10/20, 운영체제 10/22"의 중간고사 */
const KIND_ONLY = /^(?:중간고사|기말고사|쪽지시험|시험|퀴즈|과제|숙제|레포트|리포트|보고서)$/;

function pickTitle(scan: Scan, trail: Trail, f: UnitFacts, d: DateToken, kind: Kind, titleUnit: Unit, flag: Flag): Pick<Item, 'title' | 'generic' | 'lenders'> & { from: Unit } {
  const { u } = f;
  if (f.thing && (titleUnit === u || f.ownCues.length === 0)) return { title: f.thing, generic: true, from: u, lenders: [] };
  const { from, found } = findName(scan, trail, f, d, kind, titleUnit);
  let { text: title, by } = found;
  title = title && cleanTitle(title, kind);
  // 제목이 "중간고사"뿐이면 묶음의 첫 줄이나 앞말에서 과목 이름을 찾는다.
  if (PLAIN_NAME.test(title)) {
    const first = scan.blocks.get(u.block)!.units[0]!;
    const lone =
      first !== u && first.dates.length === 0 && first.cues.length === 0 && first.text.trim().length <= 20 &&
      !DETAIL_LABEL.test(first.text) && !/안녕|[?!\t|]|공지|안내|학기/.test(first.text);
    const course = lone ? rowName(first) : from === u && u.dates.length === 1 ? rowName(u) : '';
    if (course && (lone || !noMain(u) || namesTask(course)) && !title.includes(course) && findCues(course).length === 0) {
      title = `${course} ${title}`;
      by = [...by, lone ? first : u];
    }
  }
  // 제 날짜가 있는 다른 단위의 이름은 그 날짜의 이름이다. 빌렸으면 언제나 확인을 받는다.
  const lenders = by.filter((x) => x !== u && (x.dated || x.dates.length > 0));
  flag(lenders.length > 0, MSG.borrowed);
  if (title) return { title: title.slice(0, 80), generic: noMain(from), from, lenders };
  return { title: kind === 'exam' ? '시험' : '과제', generic: true, from, lenders };
}

/** 이 단위에 적힌 이름, 날짜 없는 제목 줄, 날짜가 있는 다른 단위의 차례로 이름을 찾는다. */
function findName(scan: Scan, trail: Trail, f: UnitFacts, d: DateToken, kind: Kind, titleUnit: Unit): { from: Unit; found: Named } {
  const { u } = f;
  const { heading, last } = trail;
  const mine = ownName(u, kind, d);
  const titled = heading && heading.cues.some((c) => c.kind === kind && !c.generic) ? heading : null;

  if (!noMain(titleUnit)) {
    const text = phrase(titleUnit, kind, d);
    if (titleUnit === u) {
      if (/^(?:시험|과제)$/.test(text) && titled && !trail.ownBetween) return { from: u, found: name(phrase(titled, kind, d), titled) };
      const listed = text === '과제' && scan.blocks.get(u.block)!.dates > 1 ? nameAfterKind(u) : '';
      return { from: u, found: name(`${listed} ${text}`.trim(), u) };
    }
    // 다른 날짜의 이름이 "과제 1"처럼 하나를 가리키면 이 단위의 이름과 섞지 않는다.
    if (mine && titleUnit.dates.length > 0 && !KIND_ONLY.test(text)) {
      const exam = /(?:중간고사|기말고사|시험|퀴즈)$/.exec(text)?.[0];
      return exam ? { from: titleUnit, found: name(`${mine} ${exam}`, u, titleUnit) } : { from: u, found: name(mine, u) };
    }
    // "과제 3 / 표지 포함 제출 4/26"처럼 제목 아래 날짜가 하나뿐이면 제목이 곧 이름이다.
    const alone = scan.blocks.get(u.block)!.dates === 1 && !KIND_ONLY.test(text);
    const named = kind === 'exam' || alone ? '' : mine;
    const row = f.ownCues.length === 0 ? rowName(u) : named;
    if (!row || text.includes(row)) return { from: titleUnit, found: name(text, titleUnit) };
    // "자료구조 중간고사", "독후감 과제"와 "소논문 과제 초안"
    const after = f.ownCues.length > 0 && !KIND_ONLY.test(text);
    return { from: titleUnit, found: name((after ? `${text} ${row}` : `${row} ${text}`).trim(), u, titleUnit) };
  }

  if (mine) return { from: u, found: name(mine, u) };
  if (titleUnit !== u) {
    const above = ownName(titleUnit, kind, d);
    if (above) return { from: titleUnit, found: name(above, titleUnit) };
  }
  const own = phrase(u, kind, d);
  if (ORDINAL.test(own)) {
    // "과제 3 / 1차 제출 … / 2차 제출 …"
    const base = titled && titled.block === u.block ? titled : null;
    if (base) return { from: u, found: name(`${phrase(base, kind, d)} ${own}`, base, u) };
    if (!own.startsWith('최종')) return { from: u, found: name(own, u) };
  }
  const beside = scan.lines.get(u.line)!.find((x) => x !== u && x.cues.some((c) => c.kind === kind && !c.generic));
  if (beside) return { from: beside, found: name(phrase(beside, kind, d), beside) };
  if (last !== null && last.kind === kind && last.unit.block === u.block) {
    return { from: last.unit, found: name((noMain(last.unit) && ownName(last.unit, kind, d)) || phrase(last.unit, kind, d), last.unit) };
  }
  const row = rowName(titleUnit);
  // "온라인 제출 5/3"의 온라인은 이름이 아니다. 그럴 때는 종류 이름만 쓴다.
  const text = row.length < 2 ? phrase(titleUnit, kind, d) : row;
  return { from: titleUnit, found: name(kind === 'exam' || namesTask(text) ? text : '과제', titleUnit) };
}
