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
    // 성공 응답인데 읽을 수 없으면 서버가 무엇을 했는지 알 수 없다.
    if (status >= 200 && status < 300) {
      throw new ApiFailure(0, 'bad_response', '응답을 제대로 받지 못했어요. 다시 해 주세요.');
    }
  }
  if (status >= 200 && status < 300) return data as T;
  throw new ApiFailure(
    status,
    data?.error?.code ?? 'internal',
    data?.error?.message ?? '문제가 생겼어요. 잠시 뒤에 다시 해 주세요.',
  );
}

export const isSignedOut = (error: unknown) => error instanceof ApiFailure && error.code === 'unauthenticated';

/** 서버가 처리했는지 알 수 없는 실패 */
export const isUnsure = (error: unknown): error is ApiFailure =>
  error instanceof ApiFailure && (error.status === 0 || error.status >= 500);

/** 처리됐는지 알 수 없는 실패는 "실패했다"가 아니라 "확인하지 못했다"고 알린다. */
export async function confirmed<T>(message: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw isUnsure(error) ? new ApiFailure(error.status, error.code, message) : error;
  }
}

export function messageOf(error: unknown): string {
  if (error instanceof ApiFailure) return error.message;
  console.error(error);
  return '문제가 생겼어요. 잠시 뒤에 다시 해 주세요.';
}
