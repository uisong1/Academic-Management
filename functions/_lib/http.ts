const MAX_BODY_BYTES = 64 * 1024;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const merged = new Headers(headers);
  merged.set('Cache-Control', 'no-store');
  return Response.json(data, { status, headers: merged });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const tooLarge = () => new ApiError(413, 'too_large', '보낸 내용이 너무 커요.');
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) throw tooLarge();
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) throw tooLarge();

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    body = undefined;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'bad_request', '요청 형식이 올바르지 않아요.');
  }
  return body as Record<string, unknown>;
}
