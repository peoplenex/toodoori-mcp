import { takePendingNotice } from './notice.js';
import { ToodooriApiError } from './client.js';

/** MCP 도구 반환 형식 (텍스트 콘텐츠 한 덩어리) */
export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

/**
 * 도구 응답은 들여쓰기 없이 직렬화한다.
 *
 * LLM은 들여쓰기를 읽지 않지만 토큰은 그대로 낸다. 기본값 검색 한 번(작업 50건)에서
 * 들여쓰기만 24,416자였다, 전체 70,857자의 34%다.
 */
export function ok(data: unknown): ToolResult {
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  return { content: [{ type: 'text', text }] };
}

export function fail(e: unknown): ToolResult {
  if (e instanceof ToodooriApiError) {
    return {
      content: [
        { type: 'text', text: JSON.stringify({ error: e.message, code: e.code, status: e.status, hint: e.hint }) },
      ],
      isError: true,
    };
  }
  return { content: [{ type: 'text', text: `예상치 못한 오류: ${(e as Error).message}` }], isError: true };
}

export async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  let result: ToolResult;
  try {
    result = ok(await fn());
  } catch (e) {
    result = fail(e);
  }

  // 업데이트 안내 같은 소식은 첫 응답에 딱 한 번만 얹는다(별도 블록이라 본문 JSON은 그대로).
  const notice = takePendingNotice();
  if (notice) result.content.push({ type: 'text', text: notice });

  return result;
}

/** undefined 값 제거 (부분 바디 전송용) */
export function clean<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
