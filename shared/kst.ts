// 날짜는 'YYYY-MM-DD', 시각은 'HH:MM' 문자열로만 다룬다. 기기 시간대를 쓰는 Date 메서드는 쓰지 않는다.
const DAY = 86_400_000;
const KST_OFFSET = 9 * 3_600_000;

const toMs = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function kstNow(ms: number): { date: string; time: string } {
  const iso = new Date(ms + KST_OFFSET).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function addDays(date: string, n: number): string {
  return toDate(toMs(date) + n * DAY);
}

/** from에서 to까지의 날수. to가 앞이면 음수. */
export function daysBetween(from: string, to: string): number {
  return Math.round((toMs(to) - toMs(from)) / DAY);
}

/** 0=일, 1=월, … 6=토 */
export function weekday(date: string): number {
  return new Date(toMs(date)).getUTCDay();
}

/** 그 주의 월요일 */
export function weekStart(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

export function formatDate(date: string): string {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${'일월화수목금토'[weekday(date)]})`;
}
