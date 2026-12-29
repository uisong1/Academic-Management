const MAX_BODY_BYTES = 64 * 1024;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly headers?: HeadersInit) {
    super(message);
  }
}

/** 모든 API 응답의 헤더. 저장하지 않고, 내용을 보고 형식을 짐작하지 않고, 주소를 다른 곳에 알리지 않게 한다. */
export function apiHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  merged.set('Cache-Control', 'no-store');
  merged.set('X-Content-Type-Options', 'nosniff');
  merged.set('Referrer-Policy', 'no-referrer');
  return merged;
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  return Response.json(data, { status, headers: apiHeaders(headers) });
}

/** 본문 없는 204. */
export function noContent(headers?: HeadersInit): Response {
  return new Response(null, { status: 204, headers: apiHeaders(headers) });
}

/** Content-Length가 없거나 틀려도 한도를 넘는 순간 그만 읽는다. */
export async function readText(request: Request, maxBytes: number): Promise<string> {
  const tooLarge = () => new ApiError(413, 'too_large', '보낸 내용이 너무 커요.');
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function readJson(request: Request, maxBytes = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const text = await readText(request, maxBytes);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new ApiError(400, 'bad_request', '요청 형식이 올바르지 않아요.');
  }
  return body as Record<string, unknown>;
}

/**
 * 횟수 제한에 쓰는 접속 위치. IPv6는 한 사람이 /64를 통째로 받으므로 앞 64비트만 쓰고,
 * IPv4를 품은 주소(::ffff:a.b.c.d)는 그 IPv4로 본다.
 */
export function clientNetwork(request: Request): string {
  const ip = request.headers.get('CF-Connecting-IP') ?? '';
  if (!ip.includes(':')) return ip;
  // 끝의 점 표기 IPv4를 16진수 두 묶음으로 바꾼다.
  const hex = ip.split('%')[0]!.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
    `${((+a << 8) | +b).toString(16)}:${((+c << 8) | +d).toString(16)}`,
  );
  const [head = [], tail = []] = hex.split('::').map((part) => (part ? part.split(':') : []));
  const zeros = Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0');
  const groups = [...head, ...zeros, ...tail].map((group) => parseInt(group, 16));
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return groups.slice(6).flatMap((g) => [g >> 8, g & 0xff]).join('.');
  }
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`;
}
