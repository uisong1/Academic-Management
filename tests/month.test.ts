import { describe, expect, it } from 'vitest';
import { addMonths, monthGrid } from '../shared/month';

describe('monthGrid', () => {
  it('월요일에 시작하는 28일짜리 달은 4주다', () => {
    const grid = monthGrid('2027-02');
    expect(grid[0]![0]).toBe('2027-02-01');
    expect(grid).toHaveLength(4);
    expect(grid.at(-1)!.at(-1)).toBe('2027-02-28');
  });

  it('첫 주는 앞 달의 월요일부터 채운다', () => {
    const grid = monthGrid('2027-05');
    expect(grid[0]![0]).toBe('2027-04-26');
    expect(grid).toHaveLength(6);
    expect(grid.at(-1)).toEqual([
      '2027-05-31', '2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05', '2027-06-06',
    ]);
  });

  it('어느 달이든 모든 줄이 7칸이고 그 달의 날이 빠짐없이 한 번씩 있다', () => {
    for (let month = '2026-12', i = 0; i < 40; i++, month = addMonths(month, 1)) {
      const grid = monthGrid(month);
      expect(grid.every((week) => week.length === 7)).toBe(true);
      const [y, m] = month.split('-').map(Number);
      const days = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
      expect(grid.flat().filter((date) => date.startsWith(month))).toHaveLength(days);
      // 그 달이 없는 주는 넣지 않는다.
      expect(grid.every((week) => week.some((date) => date.startsWith(month)))).toBe(true);
    }
  });
});

describe('addMonths', () => {
  it('해를 넘긴다', () => {
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1), addMonths('2027-05', 1)]).toEqual([
      '2027-01', '2026-12', '2027-06',
    ]);
  });
});
