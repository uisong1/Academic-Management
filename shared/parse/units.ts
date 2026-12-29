import { type DateToken, type TimeToken, type Unit, within } from './types';
import { type LeftOut } from './skipped';
import { mask, normalize } from './normalise';
import { findTimes } from './times';
import { type Clock, findDates, findPacked, mergeDates } from './dates';
import { CHANGED_DOC, CHANGED_LINE, findCues, HARMLESS_CHANGE } from './cues';

// ── 단위로 나누기 ─────────────────────────────────────────────────────

interface Doc {
  units: Unit[];
  changed: boolean;
  /** 작성일이거나 바뀌기 전이라 뺀 날짜 */
  removed: LeftOut[];
}

function split(text: string, from: number, re: RegExp, holes: string): number[] {
  // 토큰 자리는 HOLE이라 구분자로 잡히지 않는다.
  const cuts = [from];
  for (const m of holes.matchAll(re)) cuts.push(from + m.index + m[0].length);
  cuts.push(from + text.length);
  return cuts;
}

const RE_SENTENCE = /(?<=[가-힣a-z)\]\u0001ㅋㅎ~])[.!?。]{1,5}\s{1,5}/gi;
const ITEM_WORD = '(?:고사|시험|퀴즈|과제|숙제|레포트|리포트|보고서|quiz|exam|midterm|assignment|homework)';
/** 쉼표 없이 이어진 절. 바로 뒤에 다른 시험·과제가 나올 때만 끊는다: "연기되었으며 퀴즈는", "연장합니다 과제 3은" */
const NEXT_ITEM = `(?<=[가-힣](?:며|만|데|음|됨|함|대|래|니다|어요|해요|돼요|에요|예요|세요))\\s(?=[^\\u0001,.]{0,14}${ITEM_WORD})`;
const RE_CHUNK = new RegExp(`[,;|\\t]|\\s\\/{1,2}\\s|\\s및\\s|그리고|(?<=[가-힣]고)\\s|·|${NEXT_ITEM}`, 'gi');

/** "기존대로", "변동 없이"처럼 바뀌지 않았다는 말. 이 말이 붙은 날짜는 "기존", "원래"가 있어도 지금 일정이다. */
const KEPT = /대로|변(?:동|경|함)(?:\s?사항)?[은는이가도]?\s?없|유지|(?:동일|똑같)|같은\s?날/;
const OLD_BEFORE = /(?:기존|원래|당초|변경\s?전|이전\s?일정|본래)[^\d\u0001]{0,8}$/;
const OLD_AFTER = /^\s?(?:에서|→|⇒|➡|->|=>|\s?-->)/;
export const NEW_AFTER = /^\s?(?:으로|로)(?!\s?(?:제출|업로드|(?:예정|공지|안내|계획)(?:된|되었던|됐던|돼|되어|이던|이었)|잡혀|잡혔던))/;
const MOVE = '(?:변경|연기|연장|옮|미루|미뤄|미뤘|미룹|미룬|늦추|늦춰|늦췄|늦춥|늘려|늘렸|늘립|늘어|당겨|당겼|당깁|앞당|바꾸|바꿔|바꿨|바뀌|바뀝|바뀐|조정|수정|정정)';
/** 바뀐 뒤의 날짜: "4/25로", "4/25까지로", "4/25까지 연장" */
const NEW_DATE = new RegExp(`${NEW_AFTER.source}|^\\s?까지(?:로|\\s?${MOVE})|^\\s?(?:에\\s?)?${MOVE}`);
/** "(4/18에서 연장)" */
const MOVED_FROM = new RegExp(`^\\s?에서\\s?${MOVE}`);
/** 지나간 일정을 꾸미는 말: "4/18 마감이었던 과제 2는", "4/20로 예정된 퀴즈를" */
const OLD_WAS = /^[^\u0001\d.,]{0,10}?(?:이었던|였던|이던|(?:으로|로)\s?(?:예정|공지|안내|계획)(?:된|되었던|됐던|되어\s?있던|돼\s?있던))\s/;
/** 절이나 문장이 끝나고 다른 일정이 시작될 수 있는 자리 */
const RE_BREAK = new RegExp(`${RE_SENTENCE.source}|${RE_CHUNK.source}`, 'gi');
const RE_TOPIC = /(?:^|[\s()\[\]])([^\s\u0001()\[\]]{1,14}?)(?:은|는|이|가)(?=\s)/g;
/** 새 일정을 여는 주어가 아니라 앞의 일정을 이어 말하는 주어 */
const SAME_TOPIC = /(?:일정|날짜|일시|일자|시간|시각|마감일?|기한|기간|제출일?|시험일)$|^\d{1,2}(?:차|번)?$/;
/** 번호나 이름 없이 부른 시험·과제. "중간고사 4/20 시험을 4/27로"의 시험은 중간고사와 같은 것이다. */
const BARE_ITEM = /^(?:시험|고사|과제|숙제)$/;
const META_BEFORE = /(?:(?:작성|등록|게시|수정|입력)(?:일시|일자|일|시간|날짜)?|공지일(?:시|자)?)\s?:?\s?$/;
const META_AFTER = /^\s?(?:작성|등록(?!금)|게시)/;

/** 자리 둘레의 단서를 "퀴즈 2"처럼 번호까지 붙여 읽는다. 마감, 제출은 세지 않는다. */
function itemsIn(text: string): { kind: string; name: string }[] {
  return findCues(text)
    .filter((c) => !c.generic)
    .map((c) => ({ kind: c.kind, name: c.word.toLowerCase() + (/^\s?#?(\d{1,2})(?!\d)/.exec(text.slice(c.at + c.word.length))?.[1] ?? '') }));
}

/**
 * 한 줄에서 앞 날짜 a가 뒤 날짜 b로 바뀐 것인가. 두 날짜 사이에서 다른 일정이 시작되면 서로 상관없는 날짜다.
 * 알 수 없으면 false를 돌려준다. 그러면 두 날짜가 모두 확인 필요와 함께 남는다.
 */
function sameItem(line: string, prevEnd: number, a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  // 아주 긴 줄에서도 두 날짜 둘레만 본다.
  if (b.start - a.end > 120) return false;
  const between = line.slice(a.end, b.start);
  if (/^\s*(?:에서|→|⇒|->|=>|-->)\s*$/.test(between)) return true;
  const cuts = [...between.matchAll(RE_BREAK)].map((m) => m.index + m[0].length);
  const lead = line.slice(Math.max(prevEnd, a.start - 40), a.start);
  const tail = line.slice(b.end, b.end + 40).split(RE_BREAK)[0]!;
  const own = itemsIn(lead).at(-1) ?? itemsIn(cuts.length > 0 ? between.slice(0, cuts[0]) : '').at(0);
  const differs = (x: { kind: string; name: string } | undefined): boolean =>
    own !== undefined && x !== undefined && (own.kind !== x.kind || (own.name !== x.name && !BARE_ITEM.test(own.name) && !BARE_ITEM.test(x.name)));
  const after = cuts.length > 0 ? between.slice(cuts[0]) : between;
  if (cuts.length > 0 && itemsIn(after).length > 0) return false;
  // 줄 끝의 "중간고사 변경"처럼 새 날짜 뒤에 나온 이름도 견준다.
  if (differs(itemsIn(after).at(-1)) || (itemsIn(after).length === 0 && differs(itemsIn(tail)[0]))) return false;
  const topic = [...` ${after}`.matchAll(RE_TOPIC)].at(-1)?.[1];
  return topic === undefined || SAME_TOPIC.test(topic) || itemsIn(topic).length > 0;
}

/** keepOld: 바뀌기 전 날짜로 보이는 것도 남긴다. */
export function readDoc(source: string, clock: Clock, keepOld: boolean): Doc {
  const units: Unit[] = [];
  const removed: LeftOut[] = [];
  let block = 0;
  let sentence = 0;
  const lines = normalize(source).split('\n');
  const masked = lines.map(mask);
  const hasCue = masked.some((l) => findCues(l).length > 0);
  const changed = masked.some((l) => CHANGED_DOC.test(l.replace(HARMLESS_CHANGE, '')));
  lines.forEach((raw, lineNo) => {
    const line = masked[lineNo]!;
    if (line.trim() === '') {
      block++;
      return;
    }
    const t = findTimes(line);
    const packed = findPacked(t.rest, hasCue);
    if (packed.unread) removed.push({ line: lineNo, ...packed.unread });
    const d = findDates(packed.rest, clock.today, packed.dates);
    let rest = d.rest;
    let times = packed.times.length > 0 ? [...t.tokens, ...packed.times].sort((a, b) => a.start - b.start) : t.tokens;
    let dates = mergeDates(d.tokens, times, d.rest.replace(/\u0001/g, ' '), clock);

    // 작성일과 바뀌기 전 날짜를 뺀다. 바로 뒤에 붙은 시각도 함께 뺀다.
    const lineChanged = changed || CHANGED_LINE.test(line);
    let ti = 0;
    const span = dates.map((x) => {
      while (ti < times.length && times[ti]!.start < x.end) ti++;
      const next = times[ti];
      const own = next && next.start - x.end < 6 && /^[\s,)]*$/.test(line.slice(x.end, next.start)) ? next : undefined;
      return { x, own, end: own ? Math.max(own.end, x.end) : x.end };
    });
    const gone = new Set<DateToken | TimeToken>();
    const old = new Set<number>();
    if (lineChanged && !keepOld) {
      const isKept = (i: number): boolean => {
        const from = Math.max(span[i - 1]?.end ?? 0, span[i]!.x.start - 20);
        const after = line.slice(span[i]!.end, Math.min(span[i + 1]?.x.start ?? Infinity, span[i]!.end + 30));
        return KEPT.test(line.slice(from, span[i]!.x.start).split(RE_BREAK).at(-1)!) || KEPT.test(after.split(/[.,;]\s|그리고|[가-힣]고\s/)[0]!);
      };
      span.forEach((s, i) => {
        const after = line.slice(s.end, s.end + 10);
        const next = span[i + 1];
        const last = span[i - 1];
        const prevEnd = last?.end ?? 0;
        const same = { start: s.x.start, end: s.end };
        const beforePrev = { start: last?.x.start ?? 0, end: prevEnd };
        const fromPrev = (): boolean => last !== undefined && sameItem(line, span[i - 2]?.end ?? 0, beforePrev, s.x);
        const was = OLD_BEFORE.exec(line.slice(Math.max(0, s.x.start - 20), s.x.start));
        // "기존 퀴즈는 4/22"의 퀴즈는 바뀐 일정과 다른 것일 수 있어 같은 일정의 새 날짜가 곁에 있을 때만 뺀다.
        if (was && !isKept(i) && (itemsIn(was[0]).length === 0 || (next && sameItem(line, prevEnd, same, next.x)) || fromPrev())) old.add(i);
        // "15:00에서 16:00로"처럼 시각만 바뀐 글의 날짜를 버리지 않도록, 같은 일정의 새 날짜가 뒤에 있을 때만 뺀다.
        if ((OLD_AFTER.test(after) || OLD_WAS.test(line.slice(s.end, s.end + 24))) && ((next && sameItem(line, prevEnd, same, next.x)) || (last && (NEW_DATE.test(line.slice(prevEnd, prevEnd + 12)) || (!old.has(i - 1) && MOVED_FROM.test(after) && fromPrev()))))) old.add(i);
        if (!NEW_DATE.test(line.slice(s.end, s.end + 12)) || i === 0) return;
        // "각각 4/27, 4/29로"처럼 이름 없이 나란히 적은 새 날짜는 건너뛰고 바로 앞의 날짜 하나만 뺀다.
        let j = i - 1;
        while (j >= 0 && /^[\s,·]*(?:과|와|및)?\s*$/.test(line.slice(span[j]!.end, span[j + 1]!.x.start))) j--;
        if (j < 0 || old.has(j) || isKept(j) || NEW_DATE.test(line.slice(span[j]!.end, span[j]!.end + 12))) return;
        if (sameItem(line, span[j - 1]?.end ?? 0, { start: span[j]!.x.start, end: span[j]!.end }, span[j + 1]!.x)) old.add(j);
      });
    }
    span.forEach((s, i) => {
      const before = line.slice(Math.max(0, s.x.start - 20), s.x.start);
      const after = line.slice(s.end, s.end + 10);
      if (!old.has(i) && !META_BEFORE.test(before) && !(META_AFTER.test(after) && s.x.year !== null)) return;
      gone.add(s.x);
      removed.push({ line: lineNo, start: s.x.start, end: s.x.end });
      if (s.own) gone.add(s.own);
    });
    if (gone.size > 0) {
      dates = dates.filter((x) => !gone.has(x));
      times = times.filter((x) => !gone.has(x));
    }

    const make = (a: number, b: number): void => {
      const text = line.slice(a, b);
      if (text.trim() === '') return;
      units.push({
        text: raw.slice(a, b),
        rest: rest.slice(a, b),
        at: a,
        line: lineNo,
        block,
        sentence,
        dates: within(dates, a, b),
        times: within(times, a, b),
        cues: findCues(rest.slice(a, b)),
        dropped: false,
      });
    };
    const sentences = split(line, 0, RE_SENTENCE, rest);
    for (let i = 0; i + 1 < sentences.length; i++) {
      const [a, b] = [sentences[i]!, sentences[i + 1]!];
      sentence++;
      const count = within(dates, a, b).length;
      if (count < 2) {
        make(a, b);
        continue;
      }
      const chunks = split(line.slice(a, b), a, RE_CHUNK, rest.slice(a, b));
      let before = true; // 앞 토막이 스스로 이름과 날짜를 모두 갖췄는가
      for (let j = 0; j + 1 < chunks.length; j++) {
        const from = chunks[j]!;
        let to = chunks[j + 1]!;
        // "퀴즈 2, 4/29(목)"의 쉼표는 이름과 날짜를 나누지 않는다. "4/22, 퀴즈 2, 4/29, 과제 3"처럼 날짜가 먼저인 글은 그대로 둔다.
        const end = chunks[j + 2];
        if (before && end !== undefined && within(dates, from, to).length === 0 && /^\s*\u0001/.test(rest.slice(to, to + 4)) &&
          itemsIn(rest.slice(from, to)).length === 1 && findCues(rest.slice(to, end)).length === 0) {
          to = end;
          j++;
        }
        make(from, to);
        before = within(dates, from, to).length > 0 && findCues(rest.slice(from, to)).length > 0;
      }
    }
  });
  return { units, changed, removed };
}
