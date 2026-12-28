import { addDays, weekStart } from './kst';

/** 'YYYY-MM'에서 n달 뒤 */
export function addMonths(month: string, n: number): string {
  const [year, number] = month.split('-').map(Number);
  const months = year! * 12 + number! - 1 + n;
  return `${String(Math.floor(months / 12)).padStart(4, '0')}-${String((months % 12) + 1).padStart(2, '0')}`;
}

/** 'YYYY-MM'의 달력. 한 줄은 월요일부터 7일이고, 앞뒤 달의 날로 빈칸을 채운다. */
export function monthGrid(month: string): string[][] {
  const next = `${addMonths(month, 1)}-01`;
  const weeks: string[][] = [];
  for (let monday = weekStart(`${month}-01`); monday < next; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
  }
  return weeks;
}
