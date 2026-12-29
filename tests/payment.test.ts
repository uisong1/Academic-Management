import { describe, expect, it } from 'vitest';
import { ApiFailure } from '../src/app/api';
import { waitForPass } from '../src/app/payment';

const state = (on: boolean, available = true) => ({
  pass: on ? { endsAt: 1 } : null,
  billing: { available, purchase: null },
});

async function run(answer: (n: number, viaPolar: boolean) => ReturnType<typeof state>, stopped = () => false) {
  const asked: { at: number; viaPolar: boolean }[] = [];
  let at = 0;
  const result = await waitForPass(
    async (viaPolar) => {
      asked.push({ at, viaPolar });
      return answer(asked.length, viaPolar);
    },
    stopped,
    async (ms) => void (at += ms),
  );
  return { result, asked, at };
}

describe('결제하고 돌아온 뒤 확인', () => {
  it('켜졌으면 바로 끝난다', async () => {
    expect(await run(() => state(true))).toMatchObject({ result: 'on', at: 0 });
  });

  it('1분 동안만 묻고, Polar에는 서버의 한도(1분에 여섯 번)보다 적게 묻는다', async () => {
    const { result, asked, at } = await run(() => state(false));
    expect([result, at, asked.length]).toEqual(['late', 60_000, 12]);
    expect(asked.filter(({ viaPolar }) => viaPolar)).toHaveLength(4);
  });

  it('도중에 실패해도 이어서 묻는다', async () => {
    const { result, asked } = await run((n) => {
      if (n < 4) throw new ApiFailure(503, 'billing_unsure', '');
      return state(true);
    });
    expect([result, asked.length]).toEqual(['on', 4]);
  });

  it('살 수 없는 계정, 로그인이 끊긴 때, 화면을 떠난 때는 그만둔다', async () => {
    expect(await run(() => state(false, false))).toMatchObject({ result: 'unavailable', at: 0 });
    const signedOut = await run(() => { throw new ApiFailure(401, 'unauthenticated', ''); });
    expect([signedOut.result, signedOut.asked.length]).toEqual(['late', 1]);
    expect((await run(() => state(false), () => true)).asked).toHaveLength(1);
  });
});
