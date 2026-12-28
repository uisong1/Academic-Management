import { afterEach, describe, expect, it } from 'vitest';
import { addDays, daysBetween, formatDate, kstNow, weekStart, weekday } from '../shared/kst';

const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe.each(['UTC', 'Asia/Seoul', 'America/Los_Angeles'])('기기 시간대 %s', (tz) => {
  it('한국 자정 직전과 직후를 구분한다', () => {
    process.env.TZ = tz;
    const before = Date.parse('2027-04-12T14:59:59Z');
    expect(kstNow(before)).toEqual({ date: '2027-04-12', time: '23:59' });
    expect(kstNow(before + 1000)).toEqual({ date: '2027-04-13', time: '00:00' });
  });
  it('날짜 계산이 시간대와 서머타임에 흔들리지 않는다', () => {
    process.env.TZ = tz;
    expect(addDays('2027-03-13', 2)).toBe('2027-03-15');
    expect(daysBetween('2027-03-13', '2027-03-15')).toBe(2);
    expect(weekday('2027-04-12')).toBe(1);
    expect(weekStart('2027-04-18')).toBe('2027-04-12');
    expect(formatDate('2026-04-20')).toBe('4/20(월)');
  });
});

describe('날짜 계산', () => {
  it('연말과 윤년을 넘는다', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(daysBetween('2026-12-28', '2027-01-05')).toBe(8);
    expect(daysBetween('2027-01-05', '2026-12-28')).toBe(-8);
    expect(daysBetween('2027-01-05', '2027-01-05')).toBe(0);
  });
  it('한 주는 월요일에 시작한다', () => {
    expect(weekday('2026-10-18')).toBe(0);
    expect(weekStart('2026-10-18')).toBe('2026-10-12');
    expect(weekStart('2026-10-12')).toBe('2026-10-12');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });
});
