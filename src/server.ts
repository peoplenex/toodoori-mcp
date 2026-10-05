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

/** 도구와 프롬프트를 등록한 서버를 만든다. 전송 연결은 부르는 쪽이 한다. */
export function createToodooriMcpServer(options: CreateToodooriMcpServerOptions): ToodooriMcpServer {
  const server = new McpServer(
    { name: 'toodoori-mcp', version: VERSION },
    options.maxToolInputElements === undefined ? undefined : { maxToolInputElements: options.maxToolInputElements },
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
