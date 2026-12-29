import { useRef } from 'react';
import { formatDate } from '../../shared/kst';
import { isRealDate } from '../../shared/validate';
import { ItemFields } from './ItemFields';
import { openChecks, problemOf, rowState, type ImportRow, type RowInput } from './importRows';
import { Button, Field } from './ui';

const KIND = { exam: '시험', assignment: '과제' } as const;

/** 읽은 날짜와 시각. 해가 다르면 연도까지 보여 준다. */
function When({ input, today }: { input: RowInput; today: string }) {
  const year = input.dueDate.slice(0, 4);
  return (
    <span className="read-when">
      {isRealDate(input.dueDate) ? (
        <>
          {year !== today.slice(0, 4) && `${year}년 `}
          <strong>{formatDate(input.dueDate)}</strong>
        </>
      ) : (
        <strong>날짜 없음</strong>
      )}{' '}
      <strong>{input.dueTime ?? '시각 미정'}</strong>
    </span>
  );
}

/** 확인하는 줄 하나. 펼치면 칸을 고칠 수 있다. */
export function ReviewRow({
  row,
  open,
  today,
  onEdit,
  onConfirm,
  onRemove,
  onOpen,
  onHalfTime,
}: {
  row: ImportRow;
  open: boolean;
  today: string;
  onEdit: (change: Partial<RowInput>) => void;
  onConfirm: (confirmed: boolean) => void;
  onRemove: (removed: boolean) => void;
  onOpen: (open: boolean) => void;
  /** 시각 칸에 적다 만 값이 있는지 */
  onHalfTime: (half: boolean) => void;
}) {
  // 한 번 연 칸은 접어도 지우지 않는다. 적다 만 시각은 칸에만 남아 있다.
  const opened = useRef(open);
  opened.current ||= open;
  const { input } = row;
  const title = input.title.trim() || '제목 없음';
  const state = rowState(row);
  const problem = problemOf(row);
  // 날짜가 비었다는 말은 한 번만 한다.
  const reasons = row.confirmed && !problem ? [] : openChecks(row);
  const fieldsId = `${row.id}-fields`;

  if (row.removed) {
    return (
      <li className="row removed" data-row={row.id}>
        <p>
          뺐어요: <span>{title}</span>
        </p>
        <Button look="text" aria-label={`${title} 다시 넣기`} onClick={() => onRemove(false)}>
          다시 넣기
        </Button>
      </li>
    );
  }

  const details = [input.place, input.scope, input.submitMethod].filter(Boolean).join(' · ');
  return (
    <li className={`row review ${input.kind ?? ''}`} data-row={row.id} data-state={state}>
      <button type="button" className="what" aria-expanded={open} aria-controls={fieldsId} onClick={() => onOpen(!open)}>
        <span className="meta">
          <span className="kind">{input.kind ? KIND[input.kind] : '종류 미정'}</span> <When input={input} today={today} />
        </span>
        <span className="title">{title}</span>
        {input.courseName && <span className="details">{input.courseName}</span>}
        {details && <span className="details">{details}</span>}
        <span className="toggle">{open ? '접기' : '고치기'}</span>
      </button>

      {(state !== 'ready' || row.confirmed) && (
        <div className="doubt">
          {(reasons.length > 0 || problem) && (
            <p>
              <strong>확인 필요</strong> {reasons.join(' ')}
              {problem && !(reasons.length > 0 && !input.dueDate) && ` ${problem}`}
            </p>
          )}
          <div className="actions">
            {!problem && row.checks.length > 0 && (
              // 같은 버튼을 남겨 초점을 잃지 않는다.
              <Button
                look={row.confirmed ? 'text' : 'plain'}
                aria-label={row.confirmed ? `${title} 확인 취소` : `${title} 이대로 맞아요`}
                onClick={() => onConfirm(!row.confirmed)}
              >
                {row.confirmed ? '확인했어요 · 취소' : '이대로 맞아요'}
              </Button>
            )}
            {!row.confirmed && !open && (
              <Button look="text" aria-label={`${title} 빼기`} onClick={() => onRemove(true)}>
                빼기
              </Button>
            )}
          </div>
        </div>
      )}

      {opened.current && (
        <div
          id={fieldsId}
          className="row-fields"
          hidden={!open}
          // 적다 만 시각은 onChange가 오지 않는다. 칸을 떠날 때 표시하면 화면이 밀려 누르던 버튼을 놓치므로 칠 때 본다.
          onKeyUp={({ key, target }) => {
            if (!(target instanceof HTMLInputElement) || target.type !== 'time') return;
            if (target.validity.badInput) onHalfTime(true);
            // 방금 지워서 비운 것. 다시 그린 빈 칸을 지나가기만 한 것과 구별한다.
            else if (key === 'Backspace' || key === 'Delete') onHalfTime(false);
          }}
        >
          {row.source && (
            <p>
              <span className="detail-label">원문</span> {row.source}
            </p>
          )}
          <ItemFields
            value={input}
            original={row.read}
            today={today}
            prefix={`${row.id}-`}
            course={
              <Field
                label="과목 (비우면 위에 적은 과목)"
                name={`${row.id}-courseName`}
                maxLength={60}
                autoComplete="off"
                value={input.courseName}
                onChange={(event) => onEdit({ courseName: event.target.value })}
              />
            }
            onChange={onEdit}
          />
          {row.timeIncomplete && (
            <Button
              look="text"
              aria-label={`${title} 시각 비우기`}
              onClick={(event) => {
                const time = event.currentTarget.parentElement!.querySelector<HTMLInputElement>('[type=time]')!;
                // 값이 이미 ''라서, 칸에 남은 숫자는 직접 지운다.
                time.value = '';
                time.focus();
                onEdit({ dueTime: null });
              }}
            >
              시각 비우기
            </Button>
          )}
          <div className="actions">
            <Button onClick={() => onOpen(false)}>접기</Button>
            <Button look="text" aria-label={`${title} 빼기`} onClick={() => onRemove(true)}>
              빼기
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
