import { pbkdf2Sync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deriveAuthKey } from '../src/app/authKey';

describe('deriveAuthKey', () => {
  it('Node의 PBKDF2 결과와 같은 64자리 16진수다', async () => {
    const key = await deriveAuthKey('student@example.com', '비밀번호 열 글자 넘게');
    const expected = pbkdf2Sync(
      '비밀번호 열 글자 넘게'.normalize('NFC'),
      'academic-management:v1:student@example.com',
      600_000,
      32,
      'sha256',
    ).toString('hex');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(expected);
  });

  it('이메일의 대소문자와 앞뒤 공백, 한글 자모 표기가 달라도 같다', async () => {
    const [a, b] = await Promise.all([
      deriveAuthKey('student@example.com', '한글비밀번호'.normalize('NFC')),
      deriveAuthKey('  Student@Example.COM ', '한글비밀번호'.normalize('NFD')),
    ]);
    expect(b).toBe(a);
  });

  it('이메일이나 비밀번호가 다르면 다르다', async () => {
    const keys = await Promise.all([
      deriveAuthKey('a@example.com', 'password-1'),
      deriveAuthKey('b@example.com', 'password-1'),
      deriveAuthKey('a@example.com', 'password-1 '),
    ]);
    expect(new Set(keys).size).toBe(3);
  });
});
