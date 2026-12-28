import { useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Course, Item, ItemInput } from '../../shared/types';
import { validateItem } from '../../shared/validate';
import { changedFields, onlyShown } from './draft';
import { CourseButtons, ItemFields } from './ItemFields';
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

export function ItemForm({
  initial,
  courseName = '',
  courses,
  today,
  onSave,
  onDelete,
  onClose,
}: {
  /** 없으면 새 일정 */
  initial?: Item;
  /** 새 일정에 미리 채울 과목 */
  courseName?: string;
  courses: Course[];
  today: string;
  /** 저장에 실패하면 던진다. 창과 입력은 그대로 남는다. */
  onSave: (input: ItemInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const start = initial ?? { ...EMPTY, courseName };
  const [draft, setDraft] = useState<ItemInput>(start);
  const asking = useInline<'delete' | 'discard'>();
  const { busy, error, setError, run } = useAction();
  const form = useRef<HTMLFormElement>(null);

  function set(change: Partial<ItemInput>) {
    setError('');
    setDraft((current) => ({ ...current, ...change }));
  }

  function reject(name: string, message: string) {
    setError(message);
    form.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
  }

  /** 적던 내용이 있으면 닫기 전에 묻는다. */
  function keepOpen() {
    // 날짜나 시각을 적다 만 칸은 값이 비어 있다.
    const halfTyped = !!form.current?.querySelector('[type=date]:invalid, [type=time]:invalid');
    if (!halfTyped && changedFields(draft, start).length === 0) return false;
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
    const checked = validateItem(onlyShown(draft, initial));
    if (!checked.ok) return setError(checked.message);
    void run(() => onSave(checked.item));
  }

  return (
    // 저장하는 동안에는 닫히지 않게 해서, 실패했을 때 적은 내용을 잃지 않는다.
    <Modal title={initial ? '일정 수정' : '일정 추가'} onClose={onClose} locked={busy} keepOpen={keepOpen}>
      <form ref={form} onSubmit={submit} noValidate className="modal-body">
        <ItemFields
          value={draft}
          original={initial}
          today={today}
          course={
            <div>
              <Field
                label="과목"
                name="courseName"
                maxLength={60}
                autoComplete="off"
                value={draft.courseName}
                onChange={(event) => set({ courseName: event.target.value })}
              />
              <CourseButtons courses={courses} value={draft.courseName} onPick={(courseName) => set({ courseName })} />
            </div>
          }
          // 여기서는 종류가 비어 있는 때가 없다.
          onChange={(change) => set(change as Partial<ItemInput>)}
        />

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
