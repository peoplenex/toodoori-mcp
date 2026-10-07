import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriApiClient } from '../client.js';
import type { ProjectResolver } from '../lookup.js';
import type { NoticeBox } from '../notice.js';

/** local: 사용자 컴퓨터의 stdio 프로세스, remote: toodoori-server의 /mcp */
export type ServerMode = 'local' | 'remote';

/**
 * 서버 인스턴스 하나가 도구를 등록하고 실행할 때 쓰는 값.
 *
 * 원격 /mcp는 한 프로세스에서 요청마다 서버를 만든다. 프로젝트 선택기나 알림을 모듈 전역에
 * 두면 나중에 만든 사용자의 값이 먼저 만든 사용자의 도구에도 쓰인다. 사용자 A의 호출에
 * 사용자 B의 프로젝트 id가 채워지는 식이다. 그래서 인스턴스마다 이 묶음을 새로 만들고,
 * 도구는 여기서만 꺼내 쓴다.
 */
export interface ToolContext {
  server: McpServer;
  api: ToodooriApiClient;
  mode: ServerMode;
  /** 읽기만 허용된 연결이면 쓰기 도구를 등록하지 않는다 */
  readOnly: boolean;
  /** projectId를 생략한 호출을 채우는 선택기. 목록 캐시도 이 안에 있다 */
  projects: ProjectResolver;
  /** 첫 도구 응답에 한 번 붙일 알림. remote에는 없다 */
  notices: NoticeBox | null;
  /** local 전용 업로드 허용 루트 */
  uploadRoots: string[];
  /** 투두리 화면 주소. 있으면 읽기 도구 결과에 webUrl을 싣는다. 없으면(로컬 등) 싣지 않는다 */
  webBase?: string;
}
