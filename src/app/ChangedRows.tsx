import { formatDate } from '../../shared/kst';
import type { ChangedRow } from './icsRows';

/** 해가 다르면 연도까지 보여 준다. */
const when = (date: string, time: string | null, today: string) =>
  `${date.slice(0, 4) === today.slice(0, 4) ? '' : `${date.slice(0, 4)}년 `}${formatDate(date)} ${time ?? '시각 미정'}`;

/** 이미 있는 일정의 날짜나 시각이 파일에서 달라진 것. 고른 것만 바꾼다. */
export function ChangedRows({
  changed,
  today,
  onPick,
}: {
  changed: ChangedRow[];
  today: string;
  onPick: (itemId: string, picked: boolean) => void;
}) {
  return (
    <section className="changed" aria-labelledby="changed-title">
      <h3 id="changed-title">바뀐 일정 {changed.length}개</h3>
      <p className="hint">“바꾸기”를 고른 일정만 새 날짜와 시각으로 바뀌어요.</p>
      <ul>
        {changed.map(({ item, dueDate, dueTime, checks, picked }) => (
          <li key={item.id}>
            <div>
              <span className="title">{item.title}</span>
              <span className="hint">
                {item.courseName}
                {item.done && ' · 완료함'}
              </span>
              <span className="before" id={`${item.id}-before`}>
                <span className="visually-hidden">지금 </span>
                {when(item.dueDate, item.dueTime, today)}
              </span>
              <strong id={`${item.id}-after`}>
                <span aria-hidden="true">→ </span>
                <span className="visually-hidden">파일 </span>
                {when(dueDate, dueTime, today)}
              </strong>
              {checks.length > 0 && <span id={`${item.id}-checks`}>{checks.join(' ')}</span>}
            </div>
            <label className="check">
              <input
                type="checkbox"
                aria-label={`${item.title} 바꾸기`}
                aria-describedby={`${item.id}-before ${item.id}-after${checks.length > 0 ? ` ${item.id}-checks` : ''}`}
                checked={picked}
                onChange={(event) => onPick(item.id, event.target.checked)}
              />
              바꾸기
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
