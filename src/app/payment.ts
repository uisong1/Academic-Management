import type { Me } from '../../shared/types';
import { isSignedOut } from './api';

/** 결제하고 돌아온 뒤. checking은 확인하는 중, late는 1분이 지나도 켜지지 않은 것 */
export type Paying = 'checking' | 'late' | null;

/** Polar가 결제를 끝낸 뒤 여는 주소의 표시. 확인을 시작하는 데만 쓰고 이용권과는 상관없다. */
export const paidReturn = () => new URLSearchParams(location.search).has('paid');

const WAIT_MS = 5_000;
const TRIES = 12;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 1분 동안 이용권이 켜졌는지 묻는다. 대부분은 웹훅이 먼저 와서 우리 서버에만 물어도 된다.
 * 세 번에 한 번만 서버가 Polar에 묻게 한다(1분에 네 번. 서버의 한도는 여섯 번이다).
 */
export async function waitForPass(
  read: (viaPolar: boolean) => Promise<Pick<Me, 'pass' | 'billing'>>,
  stopped: () => boolean,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<'on' | 'late' | 'unavailable'> {
  for (let n = 0; n < TRIES; n++) {
    try {
      const { pass, billing } = await read(n % 3 === 1);
      if (pass) return 'on';
      if (!billing.available) return 'unavailable';
    } catch (error) {
      // 로그인 창을 닫았는데 거듭 띄우지 않는다. 나머지는 다음에 다시 묻는다.
      if (isSignedOut(error)) return 'late';
    }
    if (stopped()) return 'late';
    await wait(WAIT_MS);
    if (stopped()) return 'late';
  }
  return 'late';
}

/** 다른 화면으로 떠나는 동안 기다린다. 뒤로 가기로 돌아오거나 떠나지 못했으면 끝난다. */
export const leaving = () =>
  new Promise<void>((resolve) => {
    window.addEventListener('pageshow', () => resolve(), { once: true });
    setTimeout(resolve, 10_000);
  });
