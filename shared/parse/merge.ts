import { type Candidate, MSG, type Unit } from './types';
import { COURTESY, RE_CUE } from './cues';

export const FILLER =
  /[\u0001\s\d.,:;~()\[\]\/|\-*•·▶■□○●◦※✔#!]|까지|부터|에서|에|입니다|이에요|예요|시작|진행|실시|합니다|됩니다|일시|날짜|일자|시험일|기한|기간|시간|장소|강의실|월|일|호/g;

export interface Item extends Candidate {
  unit: Unit;
  generic: boolean;
  /** "과제 3"처럼 하나뿐인 일정의 제목 줄에서 종류를 가져왔을 때 그 줄 */
  parent: Unit | null;
  /** 제목의 말을 가져온, 제 날짜가 있는 다른 단위 */
  lenders: readonly Unit[];
}

/** 날짜, 시각, 단서를 빼면 남는 말이 없는 단위인가 */
const bare = (u: Unit): boolean =>
  u.rest.replace(COURTESY, '').replace(RE_CUE, '').replace(FILLER, '').replace(/안내|공지|봅니다|봐요|입니다|제출|하세요|해주세요|은|는|이|가|을|를/g, '') === '';

const plainTitle = (s: string): string => s.replace(/[^가-힣a-z0-9]/gi, '').toLowerCase();

/** 같은 일정을 두 번 적은 것은 합치고, 서로 어긋나는 것은 확인 필요로 둔다. */
export function finish(items: Item[]): Candidate[] {
  const kept: Item[] = [];
  const bareUnits = new Map<Unit, boolean>();
  const isBare = (u: Unit): boolean => {
    if (!bareUnits.has(u)) bareUnits.set(u, bare(u));
    return bareUnits.get(u)!;
  };
  const byDate = new Map<string, Item[]>();
  for (const it of items) {
    const key = `${it.kind}/${it.date}`;
    const same = byDate.get(key) ?? [];
    const name = plainTitle(it.title);
    const twin = same.slice(-20).find((x) => {
      const other = plainTitle(x.title);
      return it.date !== null && (it.generic || x.generic || other.includes(name) || name.includes(other));
    });
    // 단서 말고 다른 말이 양쪽에 있으면 과목이 다를 수 있으니 하나로 줄이지 않는다.
    const repeated = twin && (isBare(twin.unit) || isBare(it.unit) || plainTitle(twin.title) === name && name.length > 4 && !it.generic);
    if (twin && repeated && (twin.time === null || it.time === null || twin.time === it.time)) {
      if (twin.time === null && it.time !== null) twin.time = it.time;
      // 이름을 빌려준 바로 그 일정과 합쳐지고 제목도 그대로면, 남는 제목은 빌린 것이 아니다.
      const longer = it.title.length > twin.title.length && !it.generic;
      const returned = !longer && it.lenders.every((x) => x === twin.unit);
      if (longer) twin.title = it.title;
      twin.place ||= it.place;
      twin.scope ||= it.scope;
      twin.submitMethod ||= it.submitMethod;
      twin.checks.push(...(returned ? it.checks.filter((c) => c !== MSG.borrowed) : it.checks));
      continue;
    }
    if (twin) {
      twin.checks.push(MSG.conflict);
      it.checks.push(MSG.conflict);
    }
    same.push(it);
    byDate.set(key, same);
    kept.push(it);
  }
  // "퀴즈 2" 하나에 날짜가 여러 개면 여는 날과 마감일이 섞였을 수 있다.
  const byParent = new Map<Unit, Item[]>();
  for (const it of kept) if (it.parent) byParent.set(it.parent, [...(byParent.get(it.parent) ?? []).slice(-50), it]);
  for (const group of byParent.values()) if (group.length > 1) for (const it of group) it.checks.push(MSG.mixed);
  const byTitle = new Map<string, Item>();
  for (const it of kept) {
    const key = `${it.kind}/${plainTitle(it.title)}`;
    const first = byTitle.get(key);
    if (first && first.date !== it.date) {
      first.checks.push(MSG.conflict);
      it.checks.push(MSG.conflict);
    } else if (!first) byTitle.set(key, it);
  }
  return kept.map(({ kind, title, date, time, place, scope, submitMethod, checks }) => ({
    kind, title, date, time, place, scope, submitMethod, checks: [...new Set(checks)],
  }));
}
