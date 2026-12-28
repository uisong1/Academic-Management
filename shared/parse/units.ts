import { type Unit, within } from './types';
import { type LeftOut } from './skipped';
import { mask, normalize } from './normalise';
import { findTimes } from './times';
import { type Clock, findDates, mergeDates } from './dates';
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
const RE_CHUNK = /[,;|\t]|\s\/{1,2}\s|\s및\s|그리고|(?<=[가-힣]고)\s|·/g;

const OLD_BEFORE = /(?:기존|원래|당초|변경\s?전|이전\s?일정|본래)[^\d\u0001]{0,8}$/;
const OLD_AFTER = /^\s?(?:에서|→|⇒|➡|->|=>|\s?-->)/;
export const NEW_AFTER = /^\s?(?:으로|로)(?!\s?(?:제출|업로드))/;
const META_BEFORE = /(?:(?:작성|등록|게시|수정|입력)(?:일시|일자|일|시간|날짜)?|공지일(?:시|자)?)\s?:?\s?$/;
const META_AFTER = /^\s?(?:작성|등록(?!금)|게시)/;

/** keepOld: 바뀌기 전 날짜로 보이는 것도 남긴다. */
export function readDoc(source: string, clock: Clock, keepOld: boolean): Doc {
  const units: Unit[] = [];
  const removed: LeftOut[] = [];
  let block = 0;
  let sentence = 0;
  const lines = normalize(source).split('\n');
  const masked = lines.map(mask);
  const changed = masked.some((l) => CHANGED_DOC.test(l.replace(HARMLESS_CHANGE, '')));
  lines.forEach((raw, lineNo) => {
    const line = masked[lineNo]!;
    if (line.trim() === '') {
      block++;
      return;
    }
    const t = findTimes(line);
    const d = findDates(t.rest, clock.today);
    let rest = d.rest;
    let times = t.tokens;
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
    const hasNew = lineChanged && span.some((s) => NEW_AFTER.test(line.slice(s.end, s.end + 10)));
    const gone = new Set<unknown>();
    const isOld = (s: (typeof span)[number]): boolean => {
      const after = line.slice(s.end, s.end + 10);
      return OLD_AFTER.test(after) || (hasNew && !NEW_AFTER.test(after));
    };
    // "15:00에서 16:00로"처럼 시각만 바뀐 글의 날짜를 버리지 않도록, 줄에 새 날짜가 따로 있을 때만 뺀다.
    const replaced = span.some((s) => !isOld(s));
    for (const s of span) {
      const before = line.slice(Math.max(0, s.x.start - 20), s.x.start);
      const after = line.slice(s.end, s.end + 10);
      const meta = META_BEFORE.test(before) || (META_AFTER.test(after) && s.x.year !== null);
      const old = !keepOld && lineChanged && (OLD_BEFORE.test(before) || (replaced && isOld(s)));
      if (meta || old) {
        gone.add(s.x);
        removed.push({ line: lineNo, start: s.x.start, end: s.x.end });
        if (s.own) gone.add(s.own);
      }
    }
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
      for (let j = 0; j + 1 < chunks.length; j++) make(chunks[j]!, chunks[j + 1]!);
    }
  });
  return { units, changed, removed };
}
