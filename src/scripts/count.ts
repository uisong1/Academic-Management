// 방문 수를 센다. 쿠키를 쓰지 않고, 화면 주소와 들어온 곳의 이름만 보낸다.
import { sourceOf, type HitName } from '../../shared/hit';

const params = new URLSearchParams(location.search);

/** 저장소를 막아 둔 브라우저에서는 오류가 난다. */
function stored(storage: () => Storage, key: string, value?: string): string | null {
  try {
    if (value !== undefined) storage().setItem(key, value);
    return storage().getItem(key);
  } catch {
    return null;
  }
}

// 자동 검사와, `?test=1`로 한 번이라도 연 브라우저는 시험 방문으로 나눠 센다. `?test=0`으로 되돌린다.
const choice = params.get('test');
const mark = stored(() => localStorage, 'count-as-test', choice === '1' || choice === '0' ? choice : undefined);
const test = navigator.webdriver || (choice ?? mark) === '1';

export function count(name: HitName, source?: string) {
  void fetch('/api/hit', {
    method: 'POST',
    keepalive: true,
    credentials: 'omit',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, path: location.pathname, source, test }),
  }).catch(() => {});
}

export function countPage() {
  count('view');
  // 한 탭에서 여러 화면을 봐도 방문은 한 번이다.
  if (stored(() => sessionStorage, 'counted')) return;
  stored(() => sessionStorage, 'counted', '1');
  count('visit', sourceOf(document.referrer, params.get('from'), location.hostname));
}
