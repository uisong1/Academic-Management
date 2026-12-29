import { ChangedRows } from './ChangedRows';
import { editRow, type ImportRow } from './importRows';
import type { PasteDraft } from './pasteDraft';
import { ReviewRow } from './ReviewRow';
import { Button, Field } from './ui';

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
          새 일정이 {more}개 더 있어요. 가까운 {found}개만 보여 드려요. 저장한 뒤 파일을 다시 고르면 이어서
          가져올 수 있어요.
        </p>
      )}
      {past.length > 0 && (
        <details className="source">
          <summary>지난 일정 {past.length}개는 뺐어요.</summary>
          <p className="source-text">{past.join('\n')}</p>
        </details>
      )}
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

const SourceText = ({ text }: { text: string | null }) => (
  <details className="source">
    <summary>붙여넣은 글 보기</summary>
    <p className="source-text">{text}</p>
  </details>
);

/** 붙여넣은 글에서 무엇을 찾았는지 */
function NoticeSummary({
  found,
  text,
  onManual,
  onBack,
}: {
  found: number;
  text: string | null;
  onManual: () => void;
  onBack: () => void;
}) {
  return (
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
        <SourceText text={text} />
        <Button look="text" onClick={onBack}>
          글 고치기
        </Button>
      </div>
    </div>
  );
}

/** 가져온 뒤 남은 줄을 이어서 확인할 때 */
function LeftSummary({ saved, file, readText }: PasteDraft) {
  return (
    <div className="review-head">
      <p role="status">
        <strong>{saved}개를 저장했어요.</strong> 남은 줄은 확인하면 무료 횟수 없이 넣을 수 있어요.
      </p>
      {!file && <SourceText text={readText} />}
    </div>
  );
}

/** 읽은 줄을 확인하고 고치는 단계. 저장 버튼은 PasteFooter에 있다. */
export function PasteReview({
  draft,
  today,
  set,
  setRow,
  setOpen,
  focusNext,
  onAddSkipped,
  onManual,
  onBack,
}: {
  draft: PasteDraft;
  today: string;
  set: (change: Partial<PasteDraft>) => void;
  setRow: (id: string, change: (row: ImportRow) => ImportRow) => void;
  setOpen: (id: string, open: boolean) => void;
  /** 화면이 바뀐 뒤 초점을 둘 곳의 선택자 */
  focusNext: (selector: string) => void;
  onAddSkipped: (index: number) => void;
  onManual: () => void;
  /** 첫 단계로 돌아간다. */
  onBack: () => void;
}) {
  const { course, rows, skipped, file, changed } = draft;
  return (
    <>
      {draft.step === 'left' ? (
        <LeftSummary {...draft} />
      ) : file ? (
        <FileSummary {...file} found={rows.length} changed={changed.length} onBack={onBack} />
      ) : (
        <NoticeSummary
          found={rows.filter(({ source }) => source === undefined).length}
          text={draft.readText}
          onManual={onManual}
          onBack={onBack}
        />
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
          <Field
            label="과목"
            name="course"
            maxLength={60}
            autoComplete="off"
            hint={file && '과목이 없는 일정에 넣어요.'}
            value={course}
            onChange={(event) => set({ course: event.target.value })}
          />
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
                  focusNext(`[data-row="${row.id}"] button`);
                  setRow(row.id, (current) => ({ ...current, removed }));
                }}
                onHalfTime={(half) => {
                  if (half !== !!row.timeIncomplete) {
                    setRow(row.id, (current) => ({ ...current, timeIncomplete: half }));
                  }
                }}
                onOpen={(open) => {
                  if (!open) focusNext(`[data-row="${row.id}"] .what`);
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
                  <Button look="text" aria-label={`${line} 일정으로 추가`} onClick={() => onAddSkipped(index)}>
                    추가
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
