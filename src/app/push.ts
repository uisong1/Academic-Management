import { fromBase64Url, sha256Hex } from '../../functions/_lib/crypto';
import type { Reminders } from '../../shared/types';
import { ApiFailure, api, confirmed } from './api';

const WORKER = '/sw.js';
const SCOPE = '/app/';

/** ios: 홈 화면에 추가해야 알림을 쓸 수 있는 아이폰과 아이패드 */
export type Support = 'ready' | 'denied' | 'unsupported' | 'ios';

export function pushSupport(): Support {
  // 아이패드의 사파리는 맥이라고 알린다.
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const { standalone } = navigator as { standalone?: boolean };
  if (ios && !standalone && !matchMedia('(display-mode: standalone)').matches) return 'ios';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  return Notification.permission === 'denied' ? 'denied' : 'ready';
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration(SCOPE);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** 이 기기 말고 켜 둔 기기가 있는지 */
export const othersOn = ({ device, devices }: Pick<Reminders, 'device' | 'devices'>) => devices > (device ? 1 : 0);

/** 브라우저의 구독과 서버가 아는 이 로그인의 구독이 같을 때만 켜진 것이다. */
export async function isDeviceOn({ device }: Pick<Reminders, 'device'>): Promise<boolean> {
  if (!device || Notification.permission !== 'granted') return false;
  const subscription = await currentSubscription();
  return !!subscription && (await sha256Hex(subscription.endpoint)) === device;
}

const sameKey = (key: ArrayBuffer | null, wanted: Uint8Array) =>
  !!key && key.byteLength === wanted.length && new Uint8Array(key).every((byte, i) => byte === wanted[i]);

async function subscribe(publicKey: string): Promise<PushSubscription> {
  try {
    await navigator.serviceWorker.register(WORKER, { scope: SCOPE });
    const { pushManager } = await navigator.serviceWorker.ready;
    const key = fromBase64Url(publicKey);
    const old = await pushManager.getSubscription();
    if (old && sameKey(old.options.applicationServerKey, key)) return old;
    // 서버 키가 바뀌었으면 예전 구독으로는 보낼 수 없다.
    await old?.unsubscribe();
    return await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  } catch {
    throw new ApiFailure(0, 'push_failed', '이 브라우저에서 알림을 켜지 못했어요. 잠시 뒤에 다시 하거나 다른 브라우저로 해 주세요.');
  }
}

/** 켜는 중에는 아직 서버에 없는 구독을 지우지 않는다. */
let turningOn = false;

/** 권한을 받은 뒤 부른다. 확인용 알림이 갔는지 돌려준다. */
export async function turnOn(publicKey: string, send: (run: () => Promise<boolean>) => Promise<boolean>): Promise<boolean> {
  turningOn = true;
  try {
    const subscription = await subscribe(publicKey);
    return await send(async () => {
      try {
        const { test } = await confirmed('알림이 켜졌는지 확인하지 못했어요. 다시 눌러 주세요.', () =>
          api<{ test: 'sent' | 'failed' }>('POST', '/api/reminders/subscription', subscription.toJSON()),
        );
        return test === 'sent';
      } catch (error) {
        // 푸시 서비스가 버렸거나 거절한 구독이다. 다시 누르면 새로 만든다.
        if (error instanceof ApiFailure && ['push_gone', 'push_rejected'].includes(error.code)) await subscription.unsubscribe().catch(() => {});
        throw error;
      }
    });
  } finally {
    turningOn = false;
  }
}

/** 로그아웃하거나 껐을 때 브라우저의 구독도 지운다. 서버 쪽은 이미 지웠으므로 실패해도 알림은 오지 않는다. */
export async function forgetDevice(): Promise<void> {
  try {
    await (await currentSubscription())?.unsubscribe();
  } catch (error) {
    console.error(error);
  }
}

/**
 * 서버가 이 로그인의 것으로 알지 못하는 구독이 브라우저에 남아 있으면 지우고 true. 앞 계정의 알림이 더 오지 않는다.
 * 로그인이 바뀐 것 말고도, 계속 실패했거나 기기가 10개를 넘어 서버가 지웠을 수 있다.
 */
export async function dropStaleDevice(): Promise<boolean> {
  try {
    const subscription = await currentSubscription();
    if (!subscription || turningOn) return false;
    const { device } = await api<Reminders>('GET', '/api/reminders');
    if (turningOn || device === (await sha256Hex(subscription.endpoint))) return false;
    return await subscription.unsubscribe();
  } catch {
    // 확인하지 못했으면 그대로 둔다. 설정을 열면 실제 상태가 보인다.
    return false;
  }
}
