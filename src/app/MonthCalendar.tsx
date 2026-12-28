import { useMemo, useState } from 'react';
import { compareDue } from '../../shared/agenda';
import { formatDate, weekday } from '../../shared/kst';
import { addMonths, monthGrid } from '../../shared/month';
import type { Item } from '../../shared/types';
import { Rows, type RowActions } from './Agenda';
import { Button } from './ui';

const MIN = '2020-01';
const MAX = '2100-12';
const DAY_NAMES = '월화수목금토일';

/** 달력 칸에 적을 개수. 끝낸 과제는 따로 센다. */
function countsOf(items: Item[]) {
  const done = items.filter((item) => item.done).length;
  const exam = items.filter(({ kind }) => kind === 'exam').length;
  return [
    ['exam', '시험', exam],
    ['assignment', '과제', items.length - exam - done],
    ['finished', '완료', done],
  ].filter(([, , count]) => (count as number) > 0) as [string, string, number][];
}

export function MonthCalendar({ items, ...actions }: RowActions & { items: Item[] }) {
  const { today } = actions;
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(today);
  const byDate = useMemo(() => {
    const days = new Map<string, Item[]>();
    for (const item of [...items].sort(compareDue)) days.set(item.dueDate, [...(days.get(item.dueDate) ?? []), item]);
    return days;
  }, [items]);

  function show(next: string) {
    if (next < MIN || next > MAX) return;
    setMonth(next);
    setSelected(today.startsWith(next) ? today : null);
  }

  const [year, number] = month.split('-').map(Number);
  const chosen = selected ? byDate.get(selected) : undefined;
  return (
    <div className="calendar">
      <section aria-labelledby="month">
        <div className="month-head">
          <h2 id="month" aria-live="polite">
            {year}년 {number}월
          </h2>
          <div className="actions">
            {!today.startsWith(month) && (
              <Button look="text" onClick={() => show(today.slice(0, 7))}>
                이번 달
              </Button>
            )}
            <Button aria-label="이전 달" busy={month === MIN} onClick={() => show(addMonths(month, -1))}>
              이전
            </Button>
            <Button aria-label="다음 달" busy={month === MAX} onClick={() => show(addMonths(month, 1))}>
              다음
            </Button>
          </div>
        </div>
        <table className="month" aria-labelledby="month">
          <thead>
            <tr>
              {[...DAY_NAMES].map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {monthGrid(month).map((week) => (
              <tr key={week[0]}>
                {week.map((date) => {
                  const counts = countsOf(byDate.get(date) ?? []);
                  const [, m, d] = date.split('-').map(Number);
                  const spoken = counts.map(([, label, count]) => `, ${label} ${count}개`).join('');
                  return (
                    <td key={date} className={date.startsWith(month) ? undefined : 'outside'}>
                      <button
                        type="button"
                        aria-pressed={date === selected}
                        aria-current={date === today ? 'date' : undefined}
                        aria-label={`${m}월 ${d}일 ${'일월화수목금토'[weekday(date)]}요일${spoken}`}
                        onClick={() => setSelected(date)}
                      >
                        <span className="day">{d}</span>
                        {counts.map(([kind, label, count]) => (
                          <span key={kind} className={`count ${kind}`}>
                            {label} {count}
                          </span>
                        ))}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="day-items" aria-live="polite">
        {selected ? (
          <>
            <h2>
              {formatDate(selected)}
              {selected === today && ' 오늘'}
            </h2>
            {chosen ? <Rows items={chosen} {...actions} /> : <p className="quiet">이날은 일정이 없어요.</p>}
          </>
        ) : (
          <p className="quiet">날짜를 누르면 그날 일정이 나와요.</p>
        )}
      </section>
    </div>
  );
}
