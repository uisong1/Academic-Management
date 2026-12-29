import { describe, expect, it } from 'vitest';
import { createSync } from '../src/app/sync';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

/** 받기 요청을 하나씩 손으로 끝낸다. */
function setup() {
  const loads: ReturnType<typeof deferred<string>>[] = [];
  const applied: string[] = [];
  const sync = createSync<string>({
    load: () => {
      const next = deferred<string>();
      loads.push(next);
      return next.promise;
    },
    apply: (value) => applied.push(value),
    refreshAfter: (error) => (error as Error).message !== 'signed out',
  });
  return { sync, loads, applied };
}

describe('목록 순서 맞추기', () => {
  it('A와 B를 이어서 바꾸면 느린 B까지 끝난 뒤에 한 번만 받는다', async () => {
    const { sync, loads, applied } = setup();
    const a = deferred();
    const b = deferred();
    void sync.change(() => a.promise);
    void sync.change(() => b.promise);
    a.resolve();
    await settle();
    expect(loads).toHaveLength(0);
    b.resolve();
    await settle();
    expect(loads).toHaveLength(1);
    loads[0].resolve('A와 B 완료');
    await settle();
    expect(applied).toEqual(['A와 B 완료']);
  });

  it('바꾸는 중의 새로고침은 미뤄서, 마지막 받기가 실패해도 옛 목록이 덮어쓰지 않는다', async () => {
    const { sync, loads, applied } = setup();
    const a = deferred();
    void sync.change(() => a.promise);
    await sync.reload();
    expect(loads).toHaveLength(0);
    a.resolve();
    await settle();
    expect(loads).toHaveLength(1);
    loads[0].reject(new Error('끊김'));
    await settle();
    expect(applied).toEqual([]);
  });

  it('바꾸기 전에 보낸 새로고침이 늦게 오면 버리고 새로 받는다', async () => {
    const { sync, loads, applied } = setup();
    void sync.reload();
    await sync.change(async () => {});
    expect(loads).toHaveLength(2);
    loads[1].resolve('새 이름');
    await settle();
    loads[0].resolve('옛 이름');
    await settle();
    expect(applied).toEqual(['새 이름']);
  });

  it('바꾸는 동안 도착한 목록도 버린다', async () => {
    const { sync, loads, applied } = setup();
    const a = deferred();
    void sync.reload();
    void sync.change(() => a.promise);
    loads[0].resolve('옛 목록');
    await settle();
    expect(applied).toEqual([]);
    a.resolve();
    await settle();
    loads[1].resolve('새 목록');
    await settle();
    expect(applied).toEqual(['새 목록']);
  });

  it('새로고침이 겹치면 마지막 것만 쓴다', async () => {
    const { sync, loads, applied } = setup();
    void sync.reload();
    void sync.reload();
    loads[1].resolve('둘째');
    loads[0].resolve('첫째');
    await settle();
    expect(applied).toEqual(['둘째']);
  });

  it('바꾸기가 실패해도 오류를 알리고 목록을 다시 받는다', async () => {
    const { sync, loads } = setup();
    await expect(sync.change(() => Promise.reject(new Error('실패')))).rejects.toThrow('실패');
    expect(loads).toHaveLength(1);
  });

  it('로그인 창을 닫아서 실패했으면 다시 받지 않는다', async () => {
    const { sync, loads } = setup();
    await expect(sync.change(() => Promise.reject(new Error('signed out')))).rejects.toThrow();
    expect(loads).toHaveLength(0);
  });

  it('A가 성공한 뒤 B가 로그인 끊김으로 실패해도 A 때문에 한 번은 받는다', async () => {
    const { sync, loads } = setup();
    const a = deferred();
    const b = deferred();
    void sync.change(() => a.promise);
    const second = sync.change(() => b.promise);
    a.resolve();
    await settle();
    b.reject(new Error('signed out'));
    await expect(second).rejects.toThrow('signed out');
    expect(loads).toHaveLength(1);
  });

  it('새로고침을 직접 부르면 실패를 알려 준다', async () => {
    const { sync, loads } = setup();
    const result = sync.reload();
    loads[0].reject(new Error('끊김'));
    await expect(result).rejects.toThrow('끊김');
  });
});
