import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { McpConfig } from '../../src/config.js';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface MockHandlerResult {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
  /** 응답하지 않고 붙잡아 둔다(타임아웃 검증용) */
  hang?: boolean;
}

export type MockHandler = (req: RecordedRequest, callIndex: number) => MockHandlerResult;

export interface MockApi {
  origin: string;
  config: McpConfig;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

/** 테스트용 API 서버를 띄운다. 핸들러가 호출 순서를 보고 응답을 바꿀 수 있다. */
export async function startMockApi(handler: MockHandler): Promise<MockApi> {
  const requests: RecordedRequest[] = [];

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const record: RecordedRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(record);

      const result = handler(record, requests.length - 1);
      if (result.hang) return; // 일부러 응답하지 않는다

      const headers = { 'Content-Type': 'application/json', ...(result.headers ?? {}) };
      res.writeHead(result.status ?? 200, headers);
      res.end(result.text ?? JSON.stringify(result.json ?? { success: true, data: {} }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;

  return {
    origin,
    requests,
    config: {
      pat: 'tdr_pat_test',
      origin,
      apiBase: `${origin}/api/v1`,
      webBase: 'https://toodoori.com',
      timeoutMs: 1_000,
      maxRetries: 2,
      toolsets: [],
      uploadRoots: [],
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
