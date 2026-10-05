import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToodooriClient } from '../../src/client.js';
import { createToodooriMcpServer, type CreateToodooriMcpServerOptions } from '../../src/server.js';
import type { AccountCapabilities } from '../../src/capabilities.js';
import type { MockApi } from './mock-server.js';

export const ALL_FEATURES: AccountCapabilities = {
  known: true,
  features: { attachment: true, automation: true, export: true },
  limits: {},
};

export interface ToolCallResult {
  content: { type: string; text: string }[];
  isError?: boolean;
}

export interface Connected {
  client: Client;
  notify: (text: string) => void;
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolCallResult>;
  close: () => Promise<void>;
}

/** 팩토리로 만든 서버에 같은 프로세스 안에서 MCP 클라이언트를 붙인다(원격 /mcp가 쓰는 방식과 같다). */
export async function connectInProcess(
  mock: MockApi,
  options: Partial<CreateToodooriMcpServerOptions> = {},
): Promise<Connected> {
  const mode = options.mode ?? 'remote';
  const api =
    options.client ?? new ToodooriClient({ ...mock.config, mode, ...(mode === 'remote' ? { pat: undefined } : {}) });
  const { server, notify } = createToodooriMcpServer({
    capabilities: ALL_FEATURES,
    ...options,
    client: api,
    mode,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    notify,
    call: async (name, args = {}) => (await client.callTool({ name, arguments: args })) as ToolCallResult,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}
