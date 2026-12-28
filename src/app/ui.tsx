import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { messageOf } from './api';

/** 한 번에 하나만 실행하고, 실패하면 이유를 남긴다. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);

  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

/** 처리 중에도 초점을 잃지 않게 disabled 대신 aria-disabled를 쓴다. 두 번 누름은 useAction이 막는다. */
export function Button({
  busy = false,
  look = 'plain',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; look?: 'primary' | 'plain' | 'text' | 'danger' }) {
  return <button type="button" {...props} aria-disabled={busy || undefined} className={`button ${look}`} />;
}

export function ErrorText({ children }: { children: ReactNode }) {
  // 자리는 늘 두어야 화면 읽기 프로그램이 바뀐 글을 읽는다.
  return (
    <div role="alert" className="error">
      {children}
    </div>
  );
}

/**
 * 창 안에서 잠깐 펼치는 확인이나 입력. 닫으면 연 버튼(`data-opens`)으로 초점을 돌려준다.
 * 연 버튼이 없으면 열기 전에 초점이 있던 자리로 돌려준다.
 */
export function useInline<M extends string>() {
  const [mode, setMode] = useState<M | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const opened = useRef<{ mode: M; from: Element | null } | null>(null);

  useEffect(() => {
    if (mode || !opened.current) return;
    const { mode: last, from } = opened.current;
    opened.current = null;
    const button = area.current?.querySelector(`[data-opens="${last}"]`);
    const target = button ?? (from?.isConnected ? from : area.current?.querySelector('button'));
    (target as HTMLElement | null | undefined)?.focus();
  }, [mode]);

  function open(next: M) {
    opened.current = { mode: next, from: document.activeElement };
    setMode(next);
  }
  return { mode, area, open, close: () => setMode(null) };
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode };

export function Field({ label, hint, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function PasswordField({ label, hint, ...input }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password">
        <input
          id={id}
          name="password"
          type={shown ? 'text' : 'password'}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...input}
        />
        <Button look="text" aria-label={`${label} 보기`} aria-pressed={shown} onClick={() => setShown(!shown)}>
          {shown ? '숨기기' : '보기'}
        </Button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

/** 열려 있는 동안만 그린다. 닫히면 dialog가 원래 자리로 초점을 돌려준다. */
export function Modal({
  title,
  focus = 'h2',
  locked = false,
  keepOpen = () => false,
  onClose,
  children,
}: {
  title: string;
  /** 열릴 때 초점을 둘 곳의 선택자 */
  focus?: string;
  /** 처리 중에는 닫지 않는다. */
  locked?: boolean;
  /** 닫으려 할 때 부른다. true면 닫지 않는다. */
  keepOpen?: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const focused = useRef<HTMLElement | null>(null);

  const stays = () => locked || keepOpen();
  function reopen() {
    const last = focused.current;
    ref.current?.showModal();
    last?.focus();
  }

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>(focus)?.focus();
    return () => dialog.close();
  }, []);

  useEffect(() => {
    // 뒤쪽 화면이 함께 스크롤되지 않게 한다. 창이 겹쳐도 마지막 창이 닫힐 때 풀린다.
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = before;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby={titleId}
      onFocus={(event) => (focused.current = event.target)}
      onCancel={(event) => stays() && event.preventDefault()}
      // Esc를 거듭 누르면 브라우저가 막아 둔 창도 닫는다. 닫으면 안 될 때는 다시 연다.
      onClose={() => (stays() ? reopen() : onClose())}
    >
      <header className="modal-head">
        <h2 id={titleId} tabIndex={-1}>{title}</h2>
        <Button look="text" busy={locked} onClick={() => !stays() && onClose()}>
          닫기
        </Button>
      </header>
      {children}
    </dialog>
  );
}
