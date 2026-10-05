import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { stripSafeIntBounds } from './sanitize.js';

export { stripSafeIntBounds };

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
