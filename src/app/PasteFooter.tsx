import type { ReactNode, Ref } from 'react';
import { FREE_IMPORTS } from '../../shared/types';
import { liveCount, type PasteDraft } from './pasteDraft';
import { Button, ErrorText } from './ui';

export function LimitReached({ canBuy, onManual }: { canBuy: boolean; onManual: () => void }) {
  return (
    <div className="limit">
      <p>
        <strong>무료 가져오기 {FREE_IMPORTS}번을 모두 썼어요.</strong> 직접 입력은 계속 무료로 할 수 있어요. 더 가져올 수 있는
        학기권은 {canBuy ? '설정에서 볼 수 있어요.' : '준비 중이에요.'}
      </p>
      <Button look="primary" onClick={onManual}>
        직접 입력하기
      </Button>
    </div>
  );
}

function Discard({ draft, onClose, onKeep }: { draft: PasteDraft; onClose: () => void; onKeep: () => void }) {
  const { step, file, unsure } = draft;
  return (
    <div role="group" aria-label="닫기 확인">
      <p>
        {unsure
          ? '저장됐는지 아직 확인하지 못했어요. 닫으면 목록에서 직접 확인해 주세요.'
          : step === 'left'
            ? `남은 ${liveCount(draft)}개는 아직 저장하지 않았어요. 버리고 닫을까요?`
            : `${file ? '파일에서 읽은' : '붙여넣은 글과 고친'} 내용이 사라져요. 버리고 닫을까요?`}
      </p>
      <div className="actions">
        <Button look="danger" onClick={onClose}>
          버리고 닫기
        </Button>
        <Button autoFocus onClick={onKeep}>
          계속 쓰기
        </Button>
      </div>
    </div>
  );
}

/** 창 아래에 붙는 줄. 오류를 보이고, 닫으려 할 때는 내용 대신 묻는다. */
export function PasteFooter({
  draft,
  area,
  error,
  asking,
  hidden,
  onClose,
  onKeep,
  children,
}: {
  draft: PasteDraft;
  area: Ref<HTMLDivElement>;
  error: string | null;
  /** 닫아도 되는지 묻는 중 */
  asking: boolean;
  hidden?: boolean;
  onClose: () => void;
  onKeep: () => void;
  children: ReactNode;
}) {
  return (
    <div className="modal-foot" ref={area} hidden={hidden}>
      {error !== null && <ErrorText>{error}</ErrorText>}
      {asking ? <Discard draft={draft} onClose={onClose} onKeep={onKeep} /> : children}
    </div>
  );
}

const Left = ({ left }: { left: number }) => (
  <p className="hint">
    무료 {FREE_IMPORTS}번 중 {left}번 남음
  </p>
);

/** 첫 단계의 버튼. 앞서 고친 줄이 있으면 무엇을 하면 사라지는지 먼저 알린다. */
export function StartActions({ draft, left }: { draft: PasteDraft; left: number | null }) {
  const { text, readText, file, rows, changed } = draft;
  const edited = rows.length > 0 || changed.length > 0;
  return (
    <>
      {edited && (
        <p>
          {file
            ? '일정을 새로 찾거나 파일을 고르면'
            : text !== readText
              ? '글이 바뀌어서 다시 찾거나 파일을 고르면'
              : '캘린더 파일을 고르면'}{' '}
          앞서 고친 줄은 사라져요.
        </p>
      )}
      <div className="actions">
        <button type="submit" className="button primary">
          일정 찾기
        </button>
        {left !== null && <Left left={left} />}
      </div>
    </>
  );
}

/** 확인 단계의 버튼 */
export function ReviewActions({
  draft,
  ready,
  waiting,
  left,
  busy,
  onSave,
  onClose,
}: {
  draft: PasteDraft;
  /** 지금 저장할 수 있는 수 */
  ready: number;
  /** 확인하지 않은 줄 수 */
  waiting: number;
  left: number | null;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const following = draft.step === 'left';
  if (following && !draft.unsure && liveCount(draft) === 0) {
    return (
      <div className="actions">
        <Button look="primary" onClick={onClose}>
          닫기
        </Button>
      </div>
    );
  }
  if (!following && draft.rows.length === 0 && draft.changed.length === 0) {
    // 저장할 것이 없으므로 횟수를 쓰지 않는다.
    return (
      <div className="actions">
        <Button look="primary" onClick={onClose}>
          닫기
        </Button>
        <p>
          <strong>새로 바뀐 일정이 없어요.</strong>
        </p>
      </div>
    );
  }
  return (
    <div className="actions save-rows">
      <Button look="primary" busy={busy} onClick={onSave}>
        {busy ? '저장하는 중' : draft.unsure ? '저장 다시 확인하기' : `${ready}개 저장`}
      </Button>
      <p role="status">
        {waiting > 0 && (
          <>
            <strong>
              확인 안 한 {waiting}개는 {following ? '아직 저장하지 않아요.' : '저장한 뒤에 이어서 확인할 수 있어요.'}
            </strong>{' '}
          </>
        )}
        {!following && left !== null && <span className="hint">무료 {left}번 남음</span>}
      </p>
    </div>
  );
}
