import { dDay, type Agenda as AgendaData } from '../../shared/agenda';
import { formatDate } from '../../shared/kst';
import type { Item } from '../../shared/types';
import { Button } from './ui';

const KIND = { exam: '시험', assignment: '과제' } as const;

const timeOf = (item: Item) => item.dueTime ?? '시각 미정';

/** 적어 둔 것만 보여 준다. */
function Details({ item, className }: { item: Item; className: string }) {
  const entries = [
    ['장소', item.place],
    ['범위', item.scope],
    ['제출', item.submitMethod],
  ].filter(([, value]) => value);
  if (entries.length === 0) return null;
  return (
    <span className={className}>
      {entries.map(([label, value]) => (
        <span key={label}>
          <span className="detail-label">{label}</span> {value}
        </span>
      ))}
    </span>
  );
}

function NextExam({ item, today, onOpen }: { item: Item; today: string; onOpen: (item: Item) => void }) {
  return (
    <section className="next-exam" aria-labelledby="next-exam">
      <h2 id="next-exam">다음 시험</h2>
      <p className="d-day">{dDay(item.dueDate, today)}</p>
      <p className="next-title">{item.title}</p>
      <p className="next-course">{item.courseName}</p>
      <p className="next-when">
        {formatDate(item.dueDate)} {timeOf(item)}
      </p>
      <Details item={item} className="next-details" />
      <Button look="text" onClick={() => onOpen(item)} aria-label={`${item.title} 수정`}>
        수정
      </Button>
    </section>
  );
}

export interface RowActions {
  today: string;
  onOpen: (item: Item) => void;
  onToggle: (item: Item) => void;
}

function Row({ item, today, onOpen, onToggle }: RowActions & { item: Item }) {
  const isToday = item.dueDate === today;
  return (
    <li className={`row ${item.kind}`}>
      <p className="when">
        {isToday ? (
          <strong>{timeOf(item)}</strong>
        ) : (
          <>
            <strong>{formatDate(item.dueDate)}</strong>
            <span>{timeOf(item)}</span>
            {!item.done && <span className="row-d-day">{dDay(item.dueDate, today)}</span>}
          </>
        )}
      </p>
      <button type="button" className="what" onClick={() => onOpen(item)}>
        <span className="meta">
          <span className="kind">{KIND[item.kind]}</span> {item.courseName}
        </span>
        <span className="title">{item.title}</span>
        <Details item={item} className="details" />
        <span className="visually-hidden">수정</span>
      </button>
      {item.kind === 'assignment' && (
        <Button onClick={() => onToggle(item)} aria-label={`${item.title} ${item.done ? '되돌리기' : '완료'}`}>
          {item.done ? '되돌리기' : '완료'}
        </Button>
      )}
    </li>
  );
}

export const Rows = ({ items, ...actions }: RowActions & { items: Item[] }) => (
  <ul className="rows">
    {items.map((item) => (
      <Row key={item.id} item={item} {...actions} />
    ))}
  </ul>
);

function Folded({ title, items, ...actions }: RowActions & { title: string; items: Item[] }) {
  if (items.length === 0) return null;
  return (
    <details className="folded">
      <summary>
        {title} {items.length}개
      </summary>
      <Rows items={items} {...actions} />
    </details>
  );
}

export function Agenda({
  agenda,
  left,
  ...actions
}: RowActions & {
  agenda: AgendaData;
  /** 비었을 때 "남은 …"에 이어 쓸 말 */
  left: string;
}) {
  const { nextExam } = agenda;
  // 다음 시험은 위에 크게 보이므로 목록에서 한 번 더 보여 주지 않는다.
  const groups = [
    ['지난 마감', agenda.overdue],
    ['오늘', agenda.today],
    ['이번 주', agenda.thisWeek],
    ['다음 주', agenda.nextWeek],
    ['나중', agenda.later],
  ].map(([title, items]) => ({
    title: title as string,
    items: (items as Item[]).filter((item) => item !== nextExam),
  }));
  const shown = groups.filter(({ items }) => items.length > 0);

  return (
    <div className="agenda">
      {nextExam && <NextExam item={nextExam} {...actions} />}
      <div className="list">
        {shown.map(({ title, items }) => (
          <section key={title} className={title === '지난 마감' ? 'group overdue' : 'group'}>
            <h2>{title}</h2>
            <Rows items={items} {...actions} />
          </section>
        ))}
        {shown.length === 0 && <p className="quiet">{nextExam ? '다른 일정은 없어요.' : `남은 ${left} 없어요.`}</p>}
        <Folded title="완료한 과제" items={agenda.done} {...actions} />
        <Folded title="지난 시험" items={agenda.pastExams} {...actions} />
      </div>
    </div>
  );
}
