import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';

/** zod가 정수 필드마다 붙이는 안전정수 경계 (JS Number.MAX_SAFE_INTEGER) */
const SAFE_MAX = 9007199254740991;

/**
 * JSON Schema에서 의미 없는 안전정수 경계를 제거한다(제자리 수정).
 *
 * zod v4는 `z.number().int()`를 JSON Schema로 옮길 때 항상
 * `minimum: -9007199254740991, maximum: 9007199254740991`을 붙인다. 도구 24개
 * 기준 78곳, 약 2.3KB다. 이 값은 검증에도 LLM 판단에도 보탬이 없다.
 * 사람이 지정한 경계(priority 1~5 등)는 값이 다르므로 그대로 둔다.
 */
export function stripSafeIntBounds(node: unknown): void {
  if (Array.isArray(node)) {
    for (const item of node) stripSafeIntBounds(item);
    return;
  }
  if (!node || typeof node !== 'object') return;

  const obj = node as Record<string, unknown>;
  if (obj.type === 'integer' || obj.type === 'number') {
    if (obj.minimum === -SAFE_MAX) delete obj.minimum;
    if (obj.maximum === SAFE_MAX) delete obj.maximum;
  }
  for (const value of Object.values(obj)) stripSafeIntBounds(value);
}

/**
 * 어느 전송이든 응답을 보내기 직전에 안전정수 경계를 걷어내게 한다.
 *
 * stdio는 SanitizingStdioServerTransport가 같은 일을 한다. 원격 /mcp처럼 다른 전송을 쓰는
 * 쪽은 연결하기 전에 이 함수로 감싼다. 받은 전송을 제자리에서 고쳐 그대로 돌려준다.
 */
export function withSanitizedSchemas<T extends Transport>(transport: T): T {
  const send = transport.send.bind(transport);
  transport.send = (message, options) => {
    stripSafeIntBounds((message as { result?: unknown }).result);
    return send(message, options);
  };
  return transport;
}
