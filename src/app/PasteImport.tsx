import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SubmitEvent } from 'react';
import { formatDate } from '../../shared/kst';
import { readNotice } from '../../shared/parse';
import { FREE_IMPORTS, type Course, type ImportItem, type ImportUpdate, type Item } from '../../shared/types';
import { isRealDate } from '../../shared/validate';
import { ChangedRows } from './ChangedRows';
import { FileChoice, type ReadFile } from './FileChoice';
import { sortEvents, toChanges, toFileRow, type ChangedRow } from './icsRows';
import { CourseButtons, ItemFields } from './ItemFields';
import {
  MAX_IMPORT_ITEMS, blankRow, countRows, editRow, openChecks, problemOf, rowState, saveError, toInputs, toRow,
  type ImportRow, type RowInput,
} from './importRows';
import { Button, ErrorText, Field, Modal, useAction, useInline } from './ui';
import { useBackButton } from './useBackButton';

/** 붙여넣은 글이나 고른 파일에서 읽어 고치던 줄. 화면의 메모리에만 두고 어디에도 저장하지 않는다. */
export interface PasteDraft {
  step: 'text' | 'rows';
  text: string;
  course: string;
  /** 지금 줄을 읽어 낸 글. 글이 그대로면 고치던 줄을 다시 보여 준다. */
  readText: string | null;
  /** 가져오기 번호. 다시 시도해도 바꾸지 않아서 두 번 저장되지 않는다. */
  importId: string;
  rows: ImportRow[];
  skipped: { line: string; added: boolean }[];
  open: string[];
  /** 응답을 받지 못해 저장됐는지 모른다. 알 때까지 줄을 고치지 못하게 한다. */
  unsure: boolean;
  /** 줄을 캘린더 파일에서 읽었으면 그 결과. 파일 내용은 두지 않는다. */
  file: { skipped: string[]; past: number; same: number; more: number } | null;
  /** 파일에서 날짜나 시각이 달라진 일정 */
  changed: ChangedRow[];
}

export const EMPTY_PASTE: PasteDraft = {
  step: 'text',
  text: '',
  course: '',
  readText: null,
  importId: '',
  rows: [],
  skipped: [],
  open: [],
  unsure: false,
  file: null,
  changed: [],
};

const MAX_TEXT = 40_000;
const KIND = { exam: '시험', assignment: '과제' } as const;

type Update = (change: (draft: PasteDraft) => PasteDraft) => void;

/** 파일에서 무엇을 읽고 무엇을 뺐는지 */
function FileSummary({
  found,
  changed,
  skipped,
  past,
  same,
  more,
  onBack,
}: NonNullable<PasteDraft['file']> & { found: number; changed: number; onBack: () => void }) {
  return (
    <div className="review-head">
      {found > 0 ? (
        <p>
          <strong>파일에서 새 일정 {found}개를 읽었어요.</strong> 저장하기 전에 과목, 날짜, 시각, 종류를 확인해 주세요.
        </p>
      ) : (
        changed > 0 && (
          <p>
            <strong>새 일정은 없고, 바뀐 일정이 있어요.</strong>
          </p>
        )
      )}
      {more > 0 && (
        <p>
          새 일정이 {more}개 더 있어요. 가까운 {MAX_IMPORT_ITEMS}개만 보여 드려요. 저장한 뒤 파일을 다시 고르면 이어서
          가져올 수 있어요.
        </p>
      )}
      {past > 0 && <p>지난 일정 {past}개는 뺐어요.</p>}
      {same > 0 && <p>이미 있는 일정 {same}개</p>}
      {skipped.length > 0 && (
        <details className="source">
          <summary>취소됐거나 날짜가 없어 뺀 일정 {skipped.length}개</summary>
          <p className="source-text">{skipped.join('\n')}</p>
        </details>
      )}
      <Button look="text" onClick={onBack}>
        다른 파일 고르기
      </Button>
    </div>
  );
}

function LimitReached({ onManual }: { onManual: () => void }) {
  return (
    <div className="limit">
      <p>
        <strong>무료 가져오기 {FREE_IMPORTS}번을 모두 썼어요.</strong> 직접 입력은 계속 무료로 할 수 있어요. 더 가져올 수 있는
        학기권은 준비 중이에요.
      </p>
      <Button look="primary" onClick={onManual}>
        직접 입력하기
      </Button>
    </div>
  );
}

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

function ReviewRow({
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

export function PasteImport({
  draft,
  update,
  courses,
  today,
  items,
  left,
  onSave,
  onManual,
  onClose,
}: {
  draft: PasteDraft;
  update: Update;
  courses: Course[];
  today: string;
  /** 지금 저장돼 있는 일정. 파일의 일정과 견준다. */
  items: Item[];
  /** 남은 무료 가져오기. 아직 모르면 null */
  left: number | null;
  /** 실패하면 던진다. 글과 줄은 그대로 남는다. */
  onSave: (importId: string, items: ImportItem[], updates: ImportUpdate[], leftOver: number) => Promise<void>;
  onManual: () => void;
  onClose: () => void;
}) {
  const { text, course, rows, skipped, unsure, file, changed } = draft;
  const asking = useInline<'discard'>();
  const { busy, error, setError, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  // 화면이 바뀐 뒤 초점을 둘 곳
  const next = useRef<string | null>(null);
  useEffect(() => {
    if (!next.current) return;
    form.current?.closest('dialog')?.querySelector<HTMLElement>(next.current)?.focus();
    next.current = null;
  });
  // 창은 그대로 두고 내용만 바뀌므로 맨 위부터 보이게 한다.
  useLayoutEffect(() => {
    form.current?.closest('dialog')?.scrollTo(0, 0);
  }, [draft.step]);

  const set = (change: Partial<PasteDraft>) => {
    setError('');
    update((current) => ({ ...current, ...change }));
  };
  const setRow = (id: string, change: (row: ImportRow) => ImportRow) => {
    setError('');
    update((current) => ({ ...current, rows: current.rows.map((row) => (row.id === id ? change(row) : row)) }));
  };
  const setOpen = (id: string, open: boolean) =>
    update((current) => ({
      ...current,
      open: open ? [...new Set([...current.open, id])] : current.open.filter((each) => each !== id),
    }));

  function keepOpen() {
    if (!text.trim() && rows.length === 0 && changed.length === 0) return false;
    if (asking.mode !== 'discard') asking.open('discard');
    return true;
  }
  useBackButton(() => {
    if (!busy && !keepOpen()) onClose();
  });

  function find(event: SubmitEvent) {
    event.preventDefault();
    const fail = (message: string) => {
      setError(message);
      form.current?.querySelector<HTMLElement>('[name="notice"]')?.focus();
    };
    if (!text.trim()) return fail('공지 글을 붙여 넣어 주세요.');
    if (text.length > MAX_TEXT) return fail('글이 너무 길어요. 일정이 있는 부분만 4만 자 안으로 나눠 넣어 주세요.');
    next.current = 'h2';
    if (text === draft.readText) return set({ step: 'rows' });
    const { items, skipped: lines } = readNotice(text, today);
    set({
      step: 'rows',
      readText: text,
      importId: crypto.randomUUID(),
      rows: items.map((item) => toRow(crypto.randomUUID(), item)),
      skipped: lines.map((line) => ({ line, added: false })),
      open: [],
      file: null,
      changed: [],
    });
  }

  function showFile({ events, skipped: titles }: ReadFile) {
    const sorted = sortEvents(events, items, today);
    const shown = sorted.fresh.slice(0, MAX_IMPORT_ITEMS);
    next.current = 'h2';
    set({
      step: 'rows',
      readText: null,
      importId: crypto.randomUUID(),
      rows: shown.map((event) => toFileRow(crypto.randomUUID(), event)),
      skipped: [],
      open: [],
      file: { skipped: titles, past: sorted.past, same: sorted.same, more: sorted.fresh.length - shown.length },
      changed: toChanges(sorted.changed),
    });
  }

  function addSkipped(index: number) {
    const id = crypto.randomUUID();
    next.current = `[data-row="${id}"] .row-fields input`;
    set({
      rows: [...rows, blankRow(id, skipped[index]!.line)],
      skipped: skipped.map((each, i) => (i === index ? { ...each, added: true } : each)),
      open: [...draft.open, id],
    });
  }

  const counts = countRows(rows);
  const waiting = counts.check + counts.blocked;
  const updates = changed
    .filter(({ picked }) => picked)
    .map(({ item, dueDate, dueTime }) => ({ itemId: item.id, dueDate, dueTime }));

  function save() {
    if (busy) return;
    if (!unsure) {
      // 저장하려던 줄에 적다 만 시각이 있으면, 빼고 저장하지 않고 그 칸으로 보낸다.
      const half = rows.find((row) => row.timeIncomplete && rowState({ ...row, timeIncomplete: false }) === 'ready');
      if (half) {
        next.current = `[name="${half.id}-dueTime"]`;
        setOpen(half.id, true);
        return setError('시각을 끝까지 적거나 비워 주세요.');
      }
      const problem = saveError(rows, course, updates.length);
      if (problem) {
        if (problem.field === 'course') form.current?.querySelector<HTMLElement>('[name="course"]')?.focus();
        return setError(problem.message);
      }
    }
    void run(() => onSave(draft.importId, toInputs(rows, course), updates, waiting));
  }

  const found = rows.filter(({ source }) => source === undefined).length;
  const limited = left === 0 && !unsure;
  const nothing = !!file && rows.length === 0 && changed.length === 0;

  const discard = (
    <div role="group" aria-label="닫기 확인">
      <p>
        {unsure
          ? '저장됐는지 아직 확인하지 못했어요. 닫으면 목록에서 직접 확인해 주세요.'
          : `${file ? '파일에서 읽은' : '붙여넣은 글과 고친'} 내용이 사라져요. 버리고 닫을까요?`}
      </p>
      <div className="actions">
        <Button look="danger" onClick={onClose}>
          버리고 닫기
        </Button>
        <Button autoFocus onClick={asking.close}>
          계속 쓰기
        </Button>
      </div>
    </div>
  );

  const courseField = (
    <Field
      label="과목"
      name="course"
      maxLength={60}
      autoComplete="off"
      hint={draft.step === 'rows' && file && '과목이 없는 일정에 넣어요.'}
      value={course}
      onChange={(event) => set({ course: event.target.value })}
    />
  );

  if (draft.step === 'text') {
    return (
      <Modal title="공지 붙여넣기" focus="[name=notice]" onClose={onClose} keepOpen={keepOpen}>
        <form ref={form} onSubmit={find} noValidate className="modal-body">
          {limited ? (
            <LimitReached onManual={onManual} />
          ) : (
            <>
              <div className="field">
                <label htmlFor="notice">공지 글</label>
                <textarea
                  id="notice"
                  name="notice"
                  className="notice-text"
                  rows={9}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="notice-hint"
                  placeholder={'예: 중간고사 10월 20일(화) 오후 3시, 강의실 101\n과제 2는 10/23 23:59까지'}
                  value={text}
                  onChange={(event) => set({ text: event.target.value })}
                />
                <p id="notice-hint" className="hint">
                  글은 이 브라우저 안에서만 읽어요. 서버로 보내지 않아요.
                </p>
              </div>
              <div>
                {courseField}
                <CourseButtons courses={courses} value={course} onPick={(name) => set({ course: name })} />
              </div>
              <FileChoice onRead={showFile} />
            </>
          )}
          <div className="modal-foot" ref={asking.area} hidden={limited && asking.mode !== 'discard'}>
            <ErrorText>{error}</ErrorText>
            {asking.mode === 'discard' ? (
              discard
            ) : (
              <>
                {(file || (draft.readText !== null && text !== draft.readText)) && rows.length > 0 && (
                  <p>{file ? '일정을 새로 찾으면' : '글이 바뀌어서 다시 찾으면'} 앞서 고친 줄은 사라져요.</p>
                )}
                <div className="actions">
                  <button type="submit" className="button primary">
                    일정 찾기
                  </button>
                  {left !== null && (
                    <p className="hint">
                      무료 {FREE_IMPORTS}번 중 {left}번 남음
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title="읽은 일정 확인" locked={busy} onClose={onClose} keepOpen={keepOpen}>
      {/* 칸에서 Enter를 눌러도 저장하지 않는다. 모든 줄을 본 뒤 저장 버튼을 누르게 한다. */}
      <form ref={form} onSubmit={(event) => event.preventDefault()} noValidate className="modal-body review-body">
        <fieldset disabled={unsure || busy} className="review-fields">
          {file ? (
            <FileSummary
              {...file}
              found={rows.length}
              changed={changed.length}
              onBack={() => {
                next.current = '[type="file"]';
                set({ step: 'text' });
              }}
            />
          ) : (
            <div className="review-head">
              {found > 0 ? (
                <p>
                  <strong>일정 {found}개를 찾았어요.</strong> 저장하기 전에 날짜, 시각, 종류, 장소, 범위, 제출 방법을 원문과 견줘 주세요.
                </p>
              ) : (
                <>
                  <p>
                    <strong>일정을 찾지 못했어요.</strong> 날짜와 시험, 과제라는 말이 함께 있어야 찾을 수 있어요.
                  </p>
                  <Button look="primary" onClick={onManual}>
                    직접 입력하기
                  </Button>
                </>
              )}
              <div className="source-tools">
                <details className="source">
                  <summary>붙여넣은 글 보기</summary>
                  <p className="source-text">{draft.readText}</p>
                </details>
                <Button
                  look="text"
                  onClick={() => {
                    next.current = '[name="notice"]';
                    set({ step: 'text' });
                  }}
                >
                  글 고치기
                </Button>
              </div>
            </div>
          )}
          {changed.length > 0 && (
            <ChangedRows
              changed={changed}
              today={today}
              onPick={(id, picked) =>
                set({ changed: changed.map((each) => (each.item.id === id ? { ...each, picked } : each)) })
              }
            />
          )}
          {rows.length > 0 && (
            <>
              {courseField}
              <ul className="rows">
                {rows.map((row) => (
                  <ReviewRow
                    key={row.id}
                    row={row}
                    open={draft.open.includes(row.id)}
                    today={today}
                    onEdit={(change) => setRow(row.id, (current) => editRow(current, change))}
                    onConfirm={(confirmed) => setRow(row.id, (current) => ({ ...current, confirmed }))}
                    onRemove={(removed) => {
                      next.current = `[data-row="${row.id}"] button`;
                      setRow(row.id, (current) => ({ ...current, removed }));
                    }}
                    onHalfTime={(half) => {
                      if (half !== !!row.timeIncomplete) {
                        setRow(row.id, (current) => ({ ...current, timeIncomplete: half }));
                      }
                    }}
                    onOpen={(open) => {
                      if (!open) next.current = `[data-row="${row.id}"] .what`;
                      setOpen(row.id, open);
                    }}
                  />
                ))}
              </ul>
            </>
          )}
          {skipped.length > 0 && (
            <details className="folded skipped">
              <summary>일정이 아니라고 보고 뺀 날짜 {skipped.length}개</summary>
              <p className="hint">위의 줄과 같은 글일 수 있어요. 빠진 일정이 있으면 추가해 주세요.</p>
              <ul>
                {skipped.map(({ line, added }, index) => (
                  <li key={line}>
                    <p>{line}</p>
                    {added ? (
                      <span className="hint">추가함</span>
                    ) : (
                      <Button look="text" aria-label={`${line} 일정으로 추가`} onClick={() => addSkipped(index)}>
                        추가
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </fieldset>

        {(rows.length > 0 || changed.length > 0 || nothing || asking.mode === 'discard') && (
          <div className="modal-foot" ref={asking.area}>
            {!(limited && !nothing) && <ErrorText>{error}</ErrorText>}
            {asking.mode === 'discard' ? (
              discard
            ) : nothing ? (
              // 저장할 것이 없으므로 횟수를 쓰지 않는다.
              <div className="actions">
                <Button look="primary" onClick={onClose}>
                  닫기
                </Button>
                <p>
                  <strong>새로 바뀐 일정이 없어요.</strong>
                </p>
              </div>
            ) : limited ? (
              <LimitReached onManual={onManual} />
            ) : (
              <div className="actions save-rows">
                <Button look="primary" busy={busy} onClick={save}>
                  {busy ? '저장하는 중' : unsure ? '저장 다시 확인하기' : `${counts.ready + updates.length}개 저장`}
                </Button>
                <p role="status">
                  {waiting > 0 ? (
                    <>
                      <strong>확인 안 한 {waiting}개는 저장되지 않고 사라져요.</strong>{' '}
                    </>
                  ) : null}
                  {left !== null && <span className="hint">무료 {left}번 남음</span>}
                </p>
              </div>
            )}
          </div>
        )}
      </form>
    </Modal>
  );
}
