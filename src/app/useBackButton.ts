import { useEffect, useRef } from 'react';

// 창을 닫으며 되돌리는 방문 기록. 끝나기 전에 새 창이 열리면 기다린다.
let leaving: Promise<void> | null = null;

/** 열려 있는 동안 브라우저의 뒤로 가기가 페이지를 떠나는 대신 onBack을 부르게 한다. */
export function useBackButton(onBack: () => void) {
  const latest = useRef(onBack);
  latest.current = onBack;

  useEffect(() => {
    let closed = false;
    let pushed = false;
    const push = () => {
      history.pushState({ dialog: true }, '');
      pushed = true;
    };
    const onPop = () => {
      pushed = false;
      latest.current();
      // 아직 열려 있으면 다음 뒤로 가기도 받는다.
      setTimeout(() => !closed && push());
    };
    void Promise.resolve(leaving).then(() => {
      if (closed) return;
      push();
      window.addEventListener('popstate', onPop);
    });
    return () => {
      closed = true;
      window.removeEventListener('popstate', onPop);
      if (!pushed) return;
      leaving = new Promise((resolve) => {
        window.addEventListener('popstate', () => resolve(), { once: true });
      });
      history.back();
    };
  }, []);
}
