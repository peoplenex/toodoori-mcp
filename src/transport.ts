import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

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
 * 나가는 응답에서 스키마 잡음을 걷어내는 stdio 전송.
 *
 * SDK가 zod -> JSON Schema 변환을 내부에서 하므로 변환 시점에는 손댈 곳이 없다.
 * 그래서 직렬화 직전에 한 번 훑는다.
 */
export class SanitizingStdioServerTransport extends StdioServerTransport {
  override async send(message: JSONRPCMessage): Promise<void> {
    stripSafeIntBounds((message as { result?: unknown }).result);
    return super.send(message);
  }
}
