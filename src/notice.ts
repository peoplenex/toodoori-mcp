/**
 * 한 번만 전달할 알림.
 *
 * 업데이트 안내 같은 소식은 stderr에도 남기지만, 사용자가 MCP 로그를 들여다보는 일은
 * 드물다. 그래서 첫 도구 호출 결과에 한 번 얹어 LLM이 사용자에게 말하게 한다.
 * 매 응답에 붙이면 그 자체가 잡음이자 토큰이므로 정확히 한 번만 나간다.
 *
 * 서버 인스턴스마다 하나씩 둔다. 모듈 전역에 두면 한 프로세스가 여러 사용자를 받을 때
 * 먼저 호출한 사용자 한 명의 응답에만 붙는다.
 */
export class NoticeBox {
  private pending: string | null = null;

  set(text: string): void {
    this.pending = text;
  }

  /** 대기 중인 알림을 꺼내고 비운다. */
  take(): string | null {
    const text = this.pending;
    this.pending = null;
    return text;
  }
}
