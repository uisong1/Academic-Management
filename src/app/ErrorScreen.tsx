import { Component, useEffect, useRef, type ReactNode } from 'react';

function ErrorScreen() {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="narrow">
      <h1 ref={heading} tabIndex={-1}>
        문제가 생겼어요
      </h1>
      <p>화면을 그리다가 멈췄어요. 저장한 일정은 그대로 있어요. 저장하지 않은 내용은 다시 넣어 주세요.</p>
      <button type="button" className="button primary wide" onClick={() => location.reload()}>
        다시 열기
      </button>
    </main>
  );
}

/** 그리다가 오류가 나면 빈 화면 대신 안내를 보인다. 적던 글이 섞일 수 있어 오류를 어디에도 보내지 않는다. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <ErrorScreen /> : this.props.children;
  }
}
