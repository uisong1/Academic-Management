import { useEffect, useRef, useState } from 'react';
import { Button } from './ui';

export function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [kept, setKept] = useState(false);
  const [message, setMessage] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const codeText = useRef<HTMLElement>(null);

  useEffect(() => {
    heading.current?.focus();
    // 여기서 나가면 코드를 다시 볼 수 없다.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setMessage('복사했어요.');
    } catch {
      window.getSelection()?.selectAllChildren(codeText.current!);
      setMessage('자동으로 복사하지 못했어요. 선택된 코드를 직접 복사해 주세요.');
    }
  }

  return (
    <main className="narrow">
      <h1 ref={heading} tabIndex={-1}>
        복구 코드를 적어 두세요
      </h1>
      <p>
        비밀번호를 잊었을 때 쓰는 코드예요. <strong>지금 한 번만 보여 드려요.</strong> 비밀번호와 이 코드를 모두
        잃어버리면 계정을 찾을 수 없어요.
      </p>
      <code ref={codeText} className="recovery">
        {code}
      </code>
      <div className="actions">
        <Button onClick={copy}>복사</Button>
        <span role="status" className="hint">
          {message}
        </span>
      </div>
      <label className="check">
        <input type="checkbox" checked={kept} onChange={(event) => setKept(event.target.checked)} />
        적어 두었어요
      </label>
      <button type="button" className="button primary wide" disabled={!kept} onClick={onDone}>
        일정 보러 가기
      </button>
    </main>
  );
}
