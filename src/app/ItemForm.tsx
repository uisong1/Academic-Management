import { useId, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import { dDay } from '../../shared/agenda';
import { formatDate } from '../../shared/kst';
import type { Course, Item, ItemInput, Kind } from '../../shared/types';
import { isRealDate, validateItem } from '../../shared/validate';
import { changedFields } from './draft';
import { Button, ErrorText, Field, Modal, useAction, useInline } from './ui';
import { useBackButton } from './useBackButton';

const EMPTY: ItemInput = {
  kind: 'exam',
  title: '',
  courseName: '',
  dueDate: '',
  dueTime: null,
  place: '',
  scope: '',
  submitMethod: '',
};

const MAX_COURSE_BUTTONS = 12;

const OPTIONAL = { place: 'exam', scope: 'exam', submitMethod: 'assignment' } as const;

export function ItemForm({
  initial,
  courses,
  today,
  onSave,
  onDelete,
  onClose,
}: {
  /** 없으면 새 일정 */
  initial?: Item;
  courses: Course[];
  today: string;
  /** 저장에 실패하면 던진다. 창과 입력은 그대로 남는다. */
  onSave: (input: ItemInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ItemInput>(initial ?? EMPTY);
  const asking = useInline<'delete' | 'discard'>();
  const { busy, error, setError, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  const scopeId = useId();

  function set<K extends keyof ItemInput>(name: K, value: ItemInput[K]) {
    setError('');
    setDraft((current) => ({ ...current, [name]: value }));
  }

  // 종류에 맞는 칸만 보인다. 이미 적혀 있던 칸은 종류와 달라도 보여 준다.
  const shows = (name: keyof typeof OPTIONAL) => OPTIONAL[name] === draft.kind || !!initial?.[name];

  function reject(name: string, message: string) {
    setError(message);
    form.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
  }

  /** 적던 내용이 있으면 닫기 전에 묻는다. */
  function keepOpen() {
    // 날짜나 시각을 적다 만 칸은 값이 비어 있다.
    const halfTyped = !!form.current?.querySelector('[type=date]:invalid, [type=time]:invalid');
    if (!halfTyped && changedFields(draft, initial ?? EMPTY).length === 0) return false;
    if (asking.mode !== 'discard') asking.open('discard');
    return true;
  }
  useBackButton(() => {
    if (!busy && !keepOpen()) onClose();
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!draft.title.trim()) return reject('title', '제목을 적어 주세요.');
    if (!draft.courseName.trim()) return reject('courseName', '과목을 적어 주세요.');
    if (!draft.dueDate) return reject('dueDate', '날짜를 골라 주세요.');
    // 시각을 적다 만 칸은 값이 비어 있어서, 그냥 두면 "시각 미정"으로 저장된다.
    if (form.current?.querySelector<HTMLInputElement>('[name="dueTime"]')?.validity.badInput) {
      return reject('dueTime', '시각을 끝까지 적거나 비워 주세요.');
    }
    const input = { ...draft };
    for (const name of ['place', 'scope', 'submitMethod'] as const) if (!shows(name)) input[name] = '';
    const checked = validateItem(input);
    if (!checked.ok) return setError(checked.message);
    void run(() => onSave(checked.item));
  }

  const courseButtons = [...courses].sort((a, b) => b.itemCount - a.itemCount).slice(0, MAX_COURSE_BUTTONS);

  return (
    // 저장하는 동안에는 닫히지 않게 해서, 실패했을 때 적은 내용을 잃지 않는다.
    <Modal title={initial ? '일정 수정' : '일정 추가'} onClose={onClose} locked={busy} keepOpen={keepOpen}>
      <form ref={form} onSubmit={submit} noValidate className="modal-body">
        <fieldset className="kinds">
          <legend>종류</legend>
          {(['exam', 'assignment'] as Kind[]).map((kind) => (
            <label key={kind} className={kind}>
              <input
                type="radio"
                name="kind"
                value={kind}
                checked={draft.kind === kind}
                onChange={() => set('kind', kind)}
              />
              {kind === 'exam' ? '시험' : '과제'}
            </label>
          ))}
        </fieldset>

        <Field
          label="제목"
          name="title"
          maxLength={100}
          autoComplete="off"
          placeholder={draft.kind === 'exam' ? '예: 중간고사' : '예: 과제 2'}
          value={draft.title}
          onChange={(event) => set('title', event.target.value)}
        />
        <div>
          <Field
            label="과목"
            name="courseName"
            maxLength={60}
            autoComplete="off"
            value={draft.courseName}
            onChange={(event) => set('courseName', event.target.value)}
          />
          {courseButtons.length > 0 && (
            <div className="course-buttons" role="group" aria-label="적어 둔 과목">
              {courseButtons.map(({ id, name }) => (
                <button key={id} type="button" aria-pressed={draft.courseName === name} onClick={() => set('courseName', name)}>
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="pair">
          <Field
            label={draft.kind === 'exam' ? '날짜' : '마감 날짜'}
            name="dueDate"
            type="date"
            min="2020-01-01"
            max="2100-12-31"
            hint={isRealDate(draft.dueDate) ? `${formatDate(draft.dueDate)} ${dDay(draft.dueDate, today)}` : undefined}
            value={draft.dueDate}
            onChange={(event) => set('dueDate', event.target.value)}
          />
          <Field
            label="시각"
            name="dueTime"
            type="time"
            hint={draft.dueTime ? undefined : '몰라도 괜찮아요.'}
            value={draft.dueTime ?? ''}
            onChange={(event) => set('dueTime', event.target.value || null)}
          />
        </div>
        {shows('place') && (
          <Field
            label="장소 (선택)"
            name="place"
            maxLength={100}
            autoComplete="off"
            value={draft.place}
            onChange={(event) => set('place', event.target.value)}
          />
        )}
        {shows('scope') && (
          <div className="field">
            <label htmlFor={scopeId}>범위 (선택)</label>
            <textarea
              id={scopeId}
              name="scope"
              rows={2}
              maxLength={500}
              value={draft.scope}
              onChange={(event) => set('scope', event.target.value)}
            />
          </div>
        )}
        {shows('submitMethod') && (
          <Field
            label="제출 방법 (선택)"
            name="submitMethod"
            maxLength={200}
            autoComplete="off"
            value={draft.submitMethod}
            onChange={(event) => set('submitMethod', event.target.value)}
          />
        )}

        <div className="modal-foot" ref={asking.area}>
          <ErrorText>{error}</ErrorText>
          {asking.mode === 'delete' && onDelete ? (
            <div role="group" aria-label="삭제 확인">
              <p>이 일정을 지울까요? 되돌릴 수 없어요.</p>
              <div className="actions">
                <Button look="danger" busy={busy} onClick={() => run(onDelete)}>
                  {busy ? '지우는 중' : '지우기'}
                </Button>
                <Button busy={busy} autoFocus onClick={() => !busy && asking.close()}>
                  그대로 두기
                </Button>
              </div>
            </div>
          ) : asking.mode === 'discard' ? (
            <div role="group" aria-label="닫기 확인">
              <p>저장하지 않은 내용이 있어요. 버리고 닫을까요?</p>
              <div className="actions">
                <Button look="danger" onClick={onClose}>
                  버리고 닫기
                </Button>
                <Button autoFocus onClick={asking.close}>
                  계속 쓰기
                </Button>
              </div>
            </div>
          ) : (
            <div className="actions">
              <button type="submit" className="button primary" aria-disabled={busy || undefined}>
                {busy ? '저장하는 중' : '저장'}
              </button>
              {onDelete && (
                <Button look="text" data-opens="delete" onClick={() => !busy && asking.open('delete')}>
                  삭제
                </Button>
              )}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}
