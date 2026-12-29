import { useEffect, useLayoutEffect, useRef } from 'react';
import type { SubmitEvent } from 'react';
import { formatDate } from '../../shared/kst';
import { readNotice } from '../../shared/parse';
import type { Course, ImportItem, ImportUpdate, Item } from '../../shared/types';
import type { ReadFile } from './FileChoice';
import { freshRoom, sortEvents, toChanges, toFileRow } from './icsRows';
import { blankRow, countRows, rowState, saveError, toInputs, toRow, toSaves, type ImportRow } from './importRows';
import { liveCount, type PasteDraft } from './pasteDraft';
import { LimitReached, PasteFooter, ReviewActions, StartActions } from './PasteFooter';
import { PasteReview } from './PasteReview';
import { PasteStart } from './PasteStart';
import { Modal, useAction, useInline } from './ui';
import { useBackButton } from './useBackButton';

const MAX_TEXT = 40_000;

/** 공지 글이나 캘린더 파일에서 일정을 가져오는 창. 단계를 옮기고 저장을 시작하는 일을 맡는다. */
export function PasteImport({
  draft,
  update,
  courses,
  today,
  items,
  left,
  canBuy,
  onSave,
  onSaveLeft,
  onManual,
  onClose,
}: {
  draft: PasteDraft;
  update: (change: (draft: PasteDraft) => PasteDraft) => void;
  courses: Course[];
  today: string;
  /** 지금 저장돼 있는 일정. 파일의 일정과 견준다. 아직 받지 못했으면 null */
  items: Item[] | null;
  /** 남은 무료 가져오기. 아직 모르거나 학기권이라 한도가 없으면 null */
  left: number | null;
  /** 학기권을 살 수 있는지 */
  canBuy: boolean;
  /** 실패하면 던진다. 글과 줄은 그대로 남는다. */
  onSave: (importId: string, items: ImportItem[], updates: ImportUpdate[]) => Promise<void>;
  /** 가져온 뒤 남은 것을 하나씩 저장한다. 실패하면 던지고, 저장하지 못한 줄만 남는다. */
  onSaveLeft: (saves: { id: string; item: ImportItem }[], updates: ImportUpdate[]) => Promise<void>;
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
    const dialog = form.current?.closest('dialog');
    dialog?.scrollTo(0, 0);
    if (draft.step === 'left') dialog?.querySelector('h2')?.focus();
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
    const empty =
      draft.step === 'left'
        ? !unsure && liveCount(draft) === 0
        : !text.trim() && rows.length === 0 && changed.length === 0;
    if (empty) return false;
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
    if (!items) return;
    const sorted = sortEvents(events, items, today);
    const shown = sorted.fresh.slice(0, freshRoom(sorted.changed.length));
    next.current = 'h2';
    set({
      step: 'rows',
      readText: null,
      importId: crypto.randomUUID(),
      rows: shown.map((event) => toFileRow(crypto.randomUUID(), event)),
      skipped: [],
      open: [],
      file: {
        skipped: titles,
        past: sorted.past.map(({ date, title }) => `${formatDate(date)} ${title || '제목 없음'}`),
        same: sorted.same,
        more: sorted.fresh.length - shown.length,
      },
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
    void run(() =>
      draft.step === 'left'
        ? onSaveLeft(toSaves(rows, course), updates)
        : onSave(draft.importId, toInputs(rows, course), updates),
    );
  }

  // 남은 줄은 직접 추가하는 것과 같아서 한도와 상관없다.
  const limited = left === 0 && !unsure && draft.step !== 'left';
  const nothing = !!file && rows.length === 0 && changed.length === 0;
  const footer = {
    draft,
    area: asking.area,
    asking: asking.mode === 'discard',
    onClose,
    onKeep: asking.close,
  };

  if (draft.step === 'text') {
    return (
      <Modal title="공지 붙여넣기" focus="[name=notice]" onClose={onClose} keepOpen={keepOpen}>
        <form ref={form} onSubmit={find} noValidate className="modal-body">
          {limited ? (
            <LimitReached canBuy={canBuy} onManual={onManual} />
          ) : (
            <PasteStart draft={draft} courses={courses} items={items} set={set} onFile={showFile} />
          )}
          <PasteFooter {...footer} error={error} hidden={limited && !footer.asking}>
            <StartActions draft={draft} left={left} />
          </PasteFooter>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title={draft.step === 'left' ? '남은 줄 확인' : '읽은 일정 확인'} locked={busy} onClose={onClose} keepOpen={keepOpen}>
      {/* 칸에서 Enter를 눌러도 저장하지 않는다. 모든 줄을 본 뒤 저장 버튼을 누르게 한다. */}
      <form ref={form} onSubmit={(event) => event.preventDefault()} noValidate className="modal-body review-body">
        <fieldset disabled={unsure || busy} className="review-fields">
          <PasteReview
            draft={draft}
            today={today}
            set={set}
            setRow={setRow}
            setOpen={setOpen}
            focusNext={(selector) => (next.current = selector)}
            onAddSkipped={addSkipped}
            onManual={onManual}
            onBack={() => {
              next.current = file ? '[type="file"]' : '[name="notice"]';
              set({ step: 'text' });
            }}
          />
        </fieldset>

        {(rows.length > 0 || changed.length > 0 || nothing || footer.asking) && (
          <PasteFooter {...footer} error={limited && !nothing ? null : error}>
            {limited && !nothing ? (
              <LimitReached canBuy={canBuy} onManual={onManual} />
            ) : (
              <ReviewActions
                draft={draft}
                ready={counts.ready + updates.length}
                waiting={waiting}
                left={left}
                busy={busy}
                onSave={save}
                onClose={onClose}
              />
            )}
          </PasteFooter>
        )}
      </form>
    </Modal>
  );
}
