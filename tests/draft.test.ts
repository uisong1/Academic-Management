import { describe, expect, it } from 'vitest';
import type { ItemInput } from '../shared/types';
import { ApiFailure, confirmed, isUnsure } from '../src/app/api';
import { changedFields } from '../src/app/draft';

const draft: ItemInput = {
  kind: 'exam',
  title: '중간고사',
  courseName: '자료구조',
  dueDate: '2027-04-20',
  dueTime: null,
  place: '',
  scope: '',
  submitMethod: '',
};

describe('바뀐 칸', () => {
  it('그대로면 없고, 바꾼 칸만 고른다', () => {
    expect(changedFields({ ...draft }, draft)).toEqual([]);
    expect(changedFields({ ...draft, title: '기말고사', dueTime: '09:00' }, draft)).toEqual(['title', 'dueTime']);
  });
});

describe('저장됐는지 모르는 실패', () => {
  it('끊긴 응답과 5xx만 모르는 실패다', () => {
    expect([0, 500, 503].map((status) => isUnsure(new ApiFailure(status, 'x', 'x')))).toEqual([true, true, true]);
    expect([400, 401, 404, 409].some((status) => isUnsure(new ApiFailure(status, 'x', 'x')))).toBe(false);
    expect(isUnsure(new Error('x'))).toBe(false);
  });

  it('모르는 실패만 문구를 바꾼다', async () => {
    const fail = (status: number) => () => Promise.reject(new ApiFailure(status, 'x', '원래 문구'));
    await expect(confirmed('확인하지 못했어요.', fail(0))).rejects.toMatchObject({ status: 0, message: '확인하지 못했어요.' });
    await expect(confirmed('확인하지 못했어요.', fail(500))).rejects.toMatchObject({ message: '확인하지 못했어요.' });
    await expect(confirmed('확인하지 못했어요.', fail(409))).rejects.toMatchObject({ message: '원래 문구' });
  });
});
