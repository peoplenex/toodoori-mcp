#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SanitizingStdioServerTransport } from './transport.js';
import { loadConfig } from './config.js';
import { ToodooriClient } from './client.js';
import { probeCapabilities } from './capabilities.js';
import { registerTools } from './tools/index.js';
import { registerPrompts } from './prompts.js';
import { VERSION } from './version.js';

async function main(): Promise<void> {
  const cfg = loadConfig();
  const api = new ToodooriClient(cfg);

  // 계정이 무엇을 쓸 수 있는지 먼저 본다. 실패해도 전부 등록하고 서버 판단에 맡긴다.
  const caps = await probeCapabilities(api);

  const server = new McpServer({ name: 'toodoori-mcp', version: VERSION });
  const enabled = registerTools(server, api, caps, cfg.toolsets);
  registerPrompts(server);

  const transport = new SanitizingStdioServerTransport();
  await server.connect(transport);

  // stdout은 MCP 프로토콜 전용 → 로그는 stderr로만.
  // 연결이 안 될 때 사용자가 가장 먼저 보는 줄이라, 진단에 필요한 것을 한 번에 적는다.
  const who = caps.known ? (caps.email ?? '확인됨') : '확인 실패(프로필 조회 불가, user:read 스코프 확인)';
  console.error(`[toodoori-mcp] v${VERSION} connected · API=${cfg.origin} · 계정=${who} · 도구군=${enabled.join(',')}`);
}

main().catch((err: unknown) => {
  console.error('[toodoori-mcp] fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
