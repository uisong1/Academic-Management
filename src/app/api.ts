/** status 0은 응답을 받지 못했다는 뜻이다. 서버가 처리했는지는 알 수 없다. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let status: number;
  let text: string;
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    text = await response.text();
  } catch {
    throw new ApiFailure(0, 'network', '연결이 끊겼어요. 인터넷을 확인하고 다시 해 주세요.');
  }

  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (status >= 200 && status < 300) return data as T;
  throw new ApiFailure(
    status,
    data?.error?.code ?? 'internal',
    data?.error?.message ?? '문제가 생겼어요. 잠시 뒤에 다시 해 주세요.',
  );
}

export const isSignedOut = (error: unknown) => error instanceof ApiFailure && error.code === 'unauthenticated';

export function messageOf(error: unknown): string {
  if (error instanceof ApiFailure) return error.message;
  console.error(error);
  return '문제가 생겼어요. 잠시 뒤에 다시 해 주세요.';
}
