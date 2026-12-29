/**
 * 목록을 받는 일과 바꾸는 일의 순서를 맞춘다.
 * 바꾸는 중이거나 그 전에 보낸 요청의 옛 목록은 쓰지 않고, 모두 끝난 뒤 새로 받는다.
 */
export function createSync<T>({
  load,
  apply,
  refreshAfter,
}: {
  load: () => Promise<T>;
  apply: (value: T) => void;
  /** 바꾸기가 이 오류로 실패했을 때 목록을 다시 받을지 */
  refreshAfter: (error: unknown) => boolean;
}) {
  let pending = 0;
  let latest = 0;
  let wanted = false;

  /** 바꾸는 중이면 끝난 뒤로 미룬다. */
  async function reload(): Promise<void> {
    if (pending > 0) {
      wanted = true;
      return;
    }
    const mine = ++latest;
    const value = await load();
    if (mine === latest) apply(value);
  }

  /** 이미 보이는 목록이 있으므로 실패해도 그대로 둔다. */
  const refresh = () => reload().catch(() => {});

  async function change<R>(task: () => Promise<R>): Promise<R> {
    pending++;
    // 이미 보낸 새로고침은 옛 목록을 가져온다.
    latest++;
    try {
      const result = await task();
      wanted = true;
      return result;
    } catch (error) {
      wanted ||= refreshAfter(error);
      throw error;
    } finally {
      pending--;
      if (pending === 0 && wanted) {
        wanted = false;
        void refresh();
      }
    }
  }

  return { reload, refresh, change };
}
