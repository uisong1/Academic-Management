import { useCallback, useEffect, useState } from 'react';
import type { Me } from '../../shared/types';
import { api, isSignedOut, messageOf } from './api';
import { AuthScreen } from './AuthScreen';
import { ErrorBoundary } from './ErrorScreen';
import { Home } from './Home';
import { RecoveryCode } from './RecoveryCode';
import { Button } from './ui';
import './app.css';

type Screen =
  | { name: 'loading' }
  | { name: 'error'; message: string }
  | { name: 'auth'; notice?: string }
  | { name: 'recovery'; code: string }
  | { name: 'home'; email: string; notice?: string };

interface Site {
  /** 처리방침과 약관 화면이 있는지 */
  legalReady: boolean;
  /** 아직 없으면 빈 글자 */
  contactEmail: string;
}

export default function App(site: Site) {
  return (
    <ErrorBoundary>
      <Screens {...site} />
    </ErrorBoundary>
  );
}

function Screens({ legalReady, contactEmail }: Site) {
  const [screen, setScreen] = useState<Screen>({ name: 'loading' });

  const start = useCallback(async () => {
    setScreen({ name: 'loading' });
    try {
      const me = await api<Me>('GET', '/api/me');
      setScreen({ name: 'home', email: me.user.email });
    } catch (error) {
      setScreen(isSignedOut(error) ? { name: 'auth' } : { name: 'error', message: messageOf(error) });
    }
  }, []);

  useEffect(() => void start(), [start]);

  switch (screen.name) {
    case 'loading':
      return <Loading />;
    case 'error':
      return (
        <main className="narrow">
          <h1>화면을 열지 못했어요</h1>
          <p role="alert">{screen.message}</p>
          <Button look="primary" onClick={start}>
            다시 시도
          </Button>
        </main>
      );
    case 'auth':
      return (
        <AuthScreen
          notice={screen.notice}
          legalReady={legalReady}
          onSignedIn={(code) => (code ? setScreen({ name: 'recovery', code }) : void start())}
        />
      );
    case 'recovery':
      return <RecoveryCode code={screen.code} onDone={start} />;
    case 'home':
      return (
        <Home
          key={screen.email}
          email={screen.email}
          contactEmail={contactEmail}
          initialNotice={screen.notice}
          onSignedOut={(notice) => setScreen({ name: 'auth', notice })}
          onAccountChanged={(email) =>
            setScreen({
              name: 'home',
              email,
              notice: `다른 탭에서 로그인한 계정이 바뀌었어요. 이제 ${email} 계정의 일정을 보여 드려요.`,
            })
          }
        />
      );
  }
}

export function Loading() {
  return (
    <main className="narrow">
      <p role="status">불러오는 중이에요.</p>
    </main>
  );
}
