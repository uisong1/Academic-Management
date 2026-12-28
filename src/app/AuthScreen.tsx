import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import { ApiFailure, api } from './api';
import { deriveAuthKey, normalizeEmail } from './authKey';
import { Button, ErrorText, Field, Modal, PasswordField, useAction } from './ui';

type Mode = 'login' | 'signup' | 'reset';

const MIN_PASSWORD = 10;

const TEXT: Record<Mode, { title: string; submit: string; busy: string }> = {
  login: { title: '로그인', submit: '로그인', busy: '로그인하는 중' },
  signup: { title: '가입', submit: '가입하기', busy: '가입하는 중' },
  reset: { title: '비밀번호 다시 만들기', submit: '비밀번호 바꾸기', busy: '바꾸는 중' },
};

const login = async (email: string, password: string) => {
  await api('POST', '/api/auth/login', { email, authKey: await deriveAuthKey(email, password) });
};

/** 가입이 열려 있는지. 확인 전에는 undefined, 확인하지 못하면 null. */
function useSignupOpen(wanted: boolean) {
  const [open, setOpen] = useState<boolean | null>();
  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    setOpen(undefined);
    api<{ signupOpen: boolean }>('GET', '/api/health').then(
      ({ signupOpen }) => !stale && setOpen(signupOpen),
      () => !stale && setOpen(null),
    );
    return () => {
      stale = true;
    };
  }, [wanted]);
  return open;
}

export function AuthScreen({
  notice,
  onSignedIn,
}: {
  notice?: string;
  /** 가입과 복구 뒤에는 한 번만 볼 수 있는 복구 코드가 함께 온다. */
  onSignedIn: (recoveryCode?: string) => void;
}) {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const { busy, error, setError, run } = useAction();
  const signupOpen = useSignupOpen(mode === 'signup');
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);

  function change(next: Mode) {
    if (busy) return;
    setMode(next);
    setPassword('');
    setError('');
    heading.current?.focus();
  }

  function reject(name: string, message: string) {
    setError(message);
    form.current?.querySelector<HTMLInputElement>(`[name="${name}"]`)?.focus();
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))) return reject('email', '이메일 주소를 확인해 주세요.');
    if (mode === 'reset' && !recoveryCode.trim()) return reject('recoveryCode', '복구 코드를 넣어 주세요.');
    if (!password) return reject('password', '비밀번호를 넣어 주세요.');
    if (mode !== 'login' && [...password.normalize('NFC')].length < MIN_PASSWORD) {
      return reject('password', `비밀번호는 ${MIN_PASSWORD}자 이상으로 만들어 주세요.`);
    }
    if (mode === 'signup' && signupOpen === false && !inviteCode.trim()) {
      return reject('inviteCode', '초대 코드를 넣어 주세요.');
    }

    void run(async () => {
      if (mode === 'login') {
        await login(email, password);
        return onSignedIn();
      }
      const authKey = await deriveAuthKey(email, password);
      try {
        const result = await api<{ recoveryCode: string }>(
          'POST',
          `/api/auth/${mode}`,
          mode === 'signup' ? { email, authKey, inviteCode } : { email, authKey, recoveryCode },
        );
        onSignedIn(result.recoveryCode);
      } catch (failure) {
        if (failure instanceof ApiFailure && failure.status === 0) {
          const done = mode === 'signup' ? '가입이 끝났을' : '비밀번호가 바뀌었을';
          throw new ApiFailure(0, 'network', `연결이 끊겼어요. ${done} 수도 있으니 이 비밀번호로 먼저 로그인해 보세요.`);
        }
        throw failure;
      }
    });
  }

  const text = TEXT[mode];
  return (
    <main className="narrow">
      <p className="brand">시험과제 달력</p>
      {notice && mode === 'login' && (
        <p role="status" className="note">
          {notice}
        </p>
      )}
      <h1 ref={heading} tabIndex={-1}>
        {text.title}
      </h1>
      {mode === 'signup' && signupOpen === false && (
        <p>아직 가입을 받지 않아요. 초대 코드가 있으면 넣어 주세요.</p>
      )}
      {mode === 'signup' && signupOpen === null && (
        <p>가입을 받는지 확인하지 못했어요. 초대 코드가 있으면 넣어 주세요.</p>
      )}
      {mode === 'reset' && <p>가입할 때 적어 둔 복구 코드가 필요해요.</p>}

      <form ref={form} onSubmit={submit} onChange={() => setError('')} noValidate>
        {mode === 'signup' && signupOpen !== true && signupOpen !== undefined && (
          <Field
            label="초대 코드"
            name="inviteCode"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={inviteCode}
            onChange={(event) => setInviteCode(event.target.value)}
          />
        )}
        <Field
          label="이메일"
          name="email"
          type="email"
          autoComplete="username"
          hint={mode === 'signup' ? '회원 정보는 이메일만 받아요.' : undefined}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {mode === 'reset' && (
          <Field
            label="복구 코드"
            name="recoveryCode"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={recoveryCode}
            onChange={(event) => setRecoveryCode(event.target.value)}
          />
        )}
        <PasswordField
          key={mode}
          label={mode === 'reset' ? '새 비밀번호' : '비밀번호'}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          hint={mode === 'login' ? undefined : `${MIN_PASSWORD}자 이상`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <ErrorText>{error}</ErrorText>
        <button type="submit" className="button primary wide" aria-disabled={busy || undefined}>
          {busy ? text.busy : text.submit}
        </button>
      </form>

      <nav className="auth-links" aria-label="다른 방법">
        {mode === 'login' ? (
          <>
            <Button look="text" onClick={() => change('signup')}>
              가입하기
            </Button>
            <Button look="text" onClick={() => change('reset')}>
              비밀번호를 잊었어요
            </Button>
          </>
        ) : (
          <Button look="text" onClick={() => change('login')}>
            로그인으로 돌아가기
          </Button>
        )}
      </nav>
    </main>
  );
}

/** 쓰던 내용을 둔 채 같은 계정으로 다시 로그인한다. 다른 계정에 저장되지 않게 이메일은 바꿀 수 없다. */
export function ReloginDialog({
  email,
  drafting,
  onDone,
  onClose,
}: {
  email: string;
  /** 뒤에 적던 일정이 있는지 */
  drafting: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const { busy, error, setError, run } = useAction();

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!password) return setError('비밀번호를 넣어 주세요.');
    void run(async () => {
      await login(email, password);
      onDone();
    });
  }

  return (
    <Modal title="다시 로그인해 주세요" focus="[name=password]" locked={busy} onClose={onClose}>
      <form onSubmit={submit} noValidate className="modal-body">
        <p>로그인이 끊겼어요.{drafting && ' 적던 내용은 그대로 있어요.'}</p>
        <Field label="이메일" name="email" type="email" autoComplete="username" value={email} readOnly />
        <PasswordField
          label="비밀번호"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <ErrorText>{error}</ErrorText>
        <button type="submit" className="button primary wide" aria-disabled={busy || undefined}>
          {busy ? TEXT.login.busy : '로그인하고 계속하기'}
        </button>
        <p className="hint">
          비밀번호를 잊었으면{' '}
          <a href="/app/" target="_blank" rel="noopener">
            새 탭
          </a>
          에서 “비밀번호를 잊었어요”를 눌러 복구 코드로 바꿀 수 있어요.
        </p>
      </form>
    </Modal>
  );
}
