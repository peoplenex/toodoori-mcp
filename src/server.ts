/**
 * 라이브러리 진입점 `@peoplenexteam/toodoori-mcp/server`.
 *
 * stdio 진입점(index.ts)과 toodoori-server의 원격 /mcp가 같은 도구 등록부를 쓴다.
 * 차이는 넘기는 값뿐이다.
 * - local: PAT를 붙이는 ToodooriClient, 업로드 루트, 업데이트 알림
 * - remote: 같은 프로세스의 API를 부르는 fetch를 주입한 ToodooriClient. 사용자 파일 입력과 알림은 없다
 *
 * 원격은 요청마다 이 팩토리로 서버를 새로 만든다. 인스턴스끼리 나눠 쓰는 상태는 없다.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriApiClient } from './client.js';
import type { AccountCapabilities } from './capabilities.js';
import { ProjectResolver } from './lookup.js';
import { NoticeBox } from './notice.js';
import { registerPrompts } from './prompts.js';
import { registerTools, type Toolset } from './tools/index.js';
import type { ServerMode, ToolContext } from './tools/context.js';
import { VERSION } from './version.js';

export interface CreateToodooriMcpServerOptions {
  /** 도구가 API를 부를 클라이언트 */
  client: ToodooriApiClient;
  /** 계정 자격. 부르는 쪽이 probeCapabilities로 조회해 넘긴다 */
  capabilities: AccountCapabilities;
  mode: ServerMode;
  /** 읽기만 허용된 연결이면 true. 쓰기 도구를 등록하지 않는다 */
  readOnly?: boolean;
  /** 등록할 도구군. 비어 있으면 쓸 수 있는 전부 */
  toolsets?: string[];
  /** local 전용 업로드 허용 루트. remote에서는 쓰지 않는다 */
  uploadRoots?: string[];
  /**
   * 투두리 화면 주소. 넘기면 읽기 도구 결과에 webUrl을 싣는다.
   * local에서 API가 localhost를 가리키면 부르는 쪽이 생략해, 로컬 데이터로 운영 링크를 만들지 않는다.
   */
  webBase?: string;
  /** 도구 인자 하나에 담을 수 있는 배열 원소와 객체 키의 수 (SDK maxToolInputElements) */
  maxToolInputElements?: number;
}

export interface ToodooriMcpServer {
  server: McpServer;
  /** 실제로 등록한 도구군 */
  toolsets: Toolset[];
  /** 다음 도구 응답에 한 번 붙일 알림을 둔다. remote에서는 아무것도 하지 않는다 */
  notify(text: string): void;
}

/**
 * 연결할 때 서버가 클라이언트에 건네는 사용 안내문.
 *
 * 제품 원칙(직접 선택이 주도성을 지킨다, 배열은 하되 해석하지 않는다, AI 활용 경계)을 도구를
 * 쓰는 상황에 맞게 옮긴 것이다. 디렉터리 심사가 설명문의 프롬프트 인젝션을 금지하므로
 * 명령조("반드시", "절대")와 과장을 쓰지 않고 "제품 사용 관례"로 적는다.
 */
const INSTRUCTIONS = [
  '투두리를 쓸 때의 제품 사용 관례입니다.',
  '- 완료 이력, 통계, 무늬, 회고 같은 기록은 결과에 있는 사실만 전하고, 해석하거나 평가하지 않습니다.',
  '- 기록을 전할 때는 결과의 webUrl을 함께 건네, 사용자가 투두리 화면에서 직접 보게 합니다.',
  '- 다음에 할 일과 우선순위는 사용자가 고릅니다. 후보는 마감, 단계, 라벨 같은 사실 기준으로 묶어 보여 줄 수 있습니다.',
  '- 작업 완료, 이동, 삭제는 사용자가 요청했을 때만 합니다.',
].join('\n');

/** 도구와 프롬프트를 등록한 서버를 만든다. 전송 연결은 부르는 쪽이 한다. */
export function createToodooriMcpServer(options: CreateToodooriMcpServerOptions): ToodooriMcpServer {
  const server = new McpServer(
    { name: 'toodoori-mcp', version: VERSION },
    {
      instructions: INSTRUCTIONS,
      ...(options.maxToolInputElements === undefined ? {} : { maxToolInputElements: options.maxToolInputElements }),
    },
  );
  const notices = options.mode === 'local' ? new NoticeBox() : null;

  const ctx: ToolContext = {
    server,
    api: options.client,
    mode: options.mode,
    readOnly: options.readOnly ?? false,
    projects: new ProjectResolver(options.client),
    notices,
    uploadRoots: options.mode === 'local' ? (options.uploadRoots ?? []) : [],
    webBase: options.webBase,
  };

  const toolsets = registerTools(ctx, options.capabilities, options.toolsets ?? []);
  registerPrompts(server);

  return { server, toolsets, notify: (text) => notices?.set(text) };
}

export { ToodooriClient, ToodooriApiError, hintFor } from './client.js';
export type {
  ClientMode,
  ClientOptions,
  RawResponse,
  RequestOptions,
  ToodooriApiClient,
  UploadFile,
} from './client.js';
export { probeCapabilities, hasFeature } from './capabilities.js';
export type { AccountCapabilities, FeatureKey } from './capabilities.js';
export { TOOLSETS } from './tools/index.js';
export type { Toolset } from './tools/index.js';
export type { ServerMode } from './tools/context.js';
export { stripSafeIntBounds, withSanitizedSchemas } from './sanitize.js';
export { VERSION } from './version.js';
