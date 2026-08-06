/**
 * 한 번만 전달할 알림.
 *
 * 업데이트 안내 같은 소식은 stderr에도 남기지만, 사용자가 MCP 로그를 들여다보는 일은
 * 드물다. 그래서 첫 도구 호출 결과에 한 번 얹어 LLM이 사용자에게 말하게 한다.
 * 매 응답에 붙이면 그 자체가 잡음이자 토큰이므로 정확히 한 번만 나간다.
 */
let pending: string | null = null;

export function setPendingNotice(text: string): void {
  pending = text;
}

/** 대기 중인 알림을 꺼내고 비운다. */
export function takePendingNotice(): string | null {
  const text = pending;
  pending = null;
  return text;
}
