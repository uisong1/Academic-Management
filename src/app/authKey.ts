const ITERATIONS = 600_000;

/** 서버가 이메일을 정리하는 방식과 같아야 한다. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** 비밀번호 대신 서버로 보내는 값. 비밀번호 자체는 브라우저를 떠나지 않는다. */
export async function deriveAuthKey(email: string, password: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(password.normalize('NFC')), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const salt = encoder.encode(`academic-management:v1:${normalizeEmail(email)}`);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}
