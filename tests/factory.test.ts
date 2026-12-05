import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ToodooriClient, type ToodooriApiError, hintFor } from '../src/client.js';
import { createToodooriMcpServer, withSanitizedSchemas } from '../src/server.js';
import { resolveUpload } from '../src/upload.js';
import { startMockApi, type MockApi, type MockHandler } from './helpers/mock-server.js';
import { ALL_FEATURES, connectInProcess } from './helpers/in-process.js';

interface ListedTool {
  name: string;
  inputSchema: { properties?: Record<string, unknown>; required?: string[] };
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

/** 사용자 한 명의 API. 프로젝트와 하위 프로젝트 목록을 돌려주고, 나머지는 빈 성공이다. */
function userApi(
  projects: Array<{ id: string; name: string }>,
  subProjects: Record<string, Array<{ id: string; name: string }>>,
): MockHandler {
  return (req) => {
    if (req.url === '/api/v1/projects') return { json: { success: true, data: projects } };
    const sub = /^\/api\/v1\/projects\/(\w+)\/sub-projects/.exec(req.url);
    if (sub) return { json: { success: true, data: subProjects[sub[1]] ?? [] } };
    return { json: { success: true, data: [] } };
  };
}

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of cleanups.reverse()) await close();
});

async function mockApi(handler: MockHandler): Promise<MockApi> {
  const mock = await startMockApi(handler);
  cleanups.push(mock.close);
  return mock;
}

describe('한 프로세스의 두 사용자', () => {
  it('프로젝트 id와 오류 문구가 다른 사용자에게 섞이지 않는다', async () => {
    const apiA = await mockApi(
      userApi([{ id: 'AAA111', name: '에이 프로젝트' }], { AAA111: [{ id: 'SUBA01', name: '에이 하위' }] }),
    );
    const apiB = await mockApi(
      userApi(
        [
          { id: 'BBB111', name: '비 하나' },
          { id: 'BBB222', name: '비 둘' },
        ],
        { BBB222: [{ id: 'SUBB01', name: '비 하위' }] },
      ),
    );

    // 같은 프로세스에서 서버 둘을 만든다. 예전에는 나중에 만든 B의 선택기가 A의 도구에도 쓰였다.
    const a = await connectInProcess(apiA);
    const b = await connectInProcess(apiB);
    cleanups.push(a.close, b.close);

    // 번갈아, 그리고 동시에 부른다.
    const [a1, b1, a2, b2] = await Promise.all([
      a.call('get_project_stages'),
      b.call('get_project_stages'),
      a.call('search_tasks'),
      // A의 하위 프로젝트 id를 B의 프로젝트에 넣는다
      b.call('create_task', { projectId: 'BBB222', stageId: 1, title: '할 일', subProjectId: 'SUBA01' }),
    ]);

    assert.equal(a1.isError, undefined, a1.content[0]?.text);
    assert.equal(a2.isError, undefined, a2.content[0]?.text);

    assert.equal(b1.isError, true);
    assert.ok(b1.content[0].text.includes('PROJECT_AMBIGUOUS'));
    assert.ok(b1.content[0].text.includes('BBB111(비 하나)'));
    assert.equal(b1.content[0].text.includes('AAA111'), false, 'B의 오류에 A의 프로젝트 id가 있다');
    assert.equal(b1.content[0].text.includes('에이'), false, 'B의 오류에 A의 프로젝트 이름이 있다');

    assert.equal(b2.isError, true);
    assert.ok(b2.content[0].text.includes('SUB_PROJECT_MISMATCH'));
    assert.ok(b2.content[0].text.includes('SUBB01(비 하위)'));
    assert.equal(b2.content[0].text.includes('에이'), false, 'B의 오류에 A의 하위 프로젝트 이름이 있다');

    // 각 API는 자기 사용자의 프로젝트 경로만 받았다
    assert.ok(apiA.requests.some((r) => r.url === '/api/v1/projects/AAA111/stages'));
    assert.ok(apiA.requests.some((r) => r.url.startsWith('/api/v1/projects/AAA111/tasks')));
    assert.deepEqual(
      apiA.requests.filter((r) => r.url.includes('BBB')).map((r) => r.url),
      [],
    );
    assert.deepEqual(
      apiB.requests.filter((r) => r.url.includes('AAA') || r.url.includes('SUBA01')).map((r) => r.url),
      [],
    );
    // B는 하위 프로젝트가 맞지 않아 만들기 요청까지 가지 않았다
    assert.equal(
      apiB.requests.some((r) => r.method === 'POST'),
      false,
    );
  });

  it('알림은 그 서버의 응답에만 한 번 붙는다', async () => {
    const api = await mockApi(userApi([{ id: 'AAA111', name: '에이' }], {}));
    const noticed = await connectInProcess(api, { mode: 'local' });
    const quiet = await connectInProcess(api, { mode: 'local' });
    cleanups.push(noticed.close, quiet.close);

    noticed.notify('새 버전 안내');
    const other = await quiet.call('list_projects');
    const first = await noticed.call('list_projects');
    const second = await noticed.call('list_projects');

    assert.equal(other.content.length, 1, '다른 서버의 응답에 붙었다');
    assert.equal(first.content.length, 2);
    assert.equal(first.content[1].text, '새 버전 안내');
    assert.equal(second.content.length, 1);
  });

  it('알림은 오류 응답에도 붙는다', async () => {
    const api = await mockApi(() => ({ status: 404, json: { success: false, error: '없음', code: 'NOT_FOUND' } }));
    const local = await connectInProcess(api, { mode: 'local' });
    cleanups.push(local.close);

    local.notify('새 버전 안내');
    const result = await local.call('get_task', { projectId: 'AAA111', taskNumber: 1 });

    assert.equal(result.isError, true);
    assert.equal(result.content.length, 2);
    assert.equal(result.content[1].text, '새 버전 안내');
  });
});

describe('remote 모드', () => {
  it('도구 목록에 filePath 입력이 없고, 업로드는 content와 originalName이 필수다', async () => {
    const api = await mockApi(userApi([], {}));
    const remote = await connectInProcess(api);
    cleanups.push(remote.close);

    const { tools } = (await remote.client.listTools()) as unknown as { tools: ListedTool[] };
    assert.equal(JSON.stringify(tools).includes('filePath'), false);

    for (const name of ['upload_task_attachment', 'attach_file_to_retrospective']) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, `${name}이 없다`);
      assert.deepEqual(
        ['content', 'originalName'].filter((key) => !tool.inputSchema.required?.includes(key)),
        [],
        `${name}의 필수 입력: ${tool.inputSchema.required?.join(', ')}`,
      );
    }
  });

  it('local 모드는 filePath를 그대로 받는다', async () => {
    const api = await mockApi(userApi([], {}));
    const local = await connectInProcess(api, { mode: 'local' });
    cleanups.push(local.close);

    const { tools } = (await local.client.listTools()) as unknown as { tools: ListedTool[] };
    const upload = tools.find((t) => t.name === 'upload_task_attachment');
    assert.ok(upload?.inputSchema.properties?.filePath);
  });

  it('notify를 불러도 응답에 알림이 붙지 않는다', async () => {
    const api = await mockApi(userApi([], {}));
    const remote = await connectInProcess(api);
    cleanups.push(remote.close);

    remote.notify('새 버전 안내');
    const result = await remote.call('list_projects');
    assert.equal(result.content.length, 1);
  });

  it('읽기 전용 연결에는 읽기 도구만 등록한다', async () => {
    const api = await mockApi(userApi([], {}));
    const reader = await connectInProcess(api, { readOnly: true });
    cleanups.push(reader.close);

    const { tools } = (await reader.client.listTools()) as unknown as { tools: ListedTool[] };
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('get_task'));
    assert.equal(names.includes('create_task'), false);
    assert.deepEqual(
      tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name),
      [],
    );
    assert.equal(tools.length, 25);
  });

  it('업로드에 filePath가 들어와도 파일을 읽지 않는다', async () => {
    await assert.rejects(
      () => resolveUpload({ filePath: '/etc/hosts' }, { uploadRoots: [], allowFilePath: false }),
      (e: ToodooriApiError) => e.code === 'VALIDATION_ERROR' && e.message.includes('filePath'),
    );
  });
});

describe('도구 annotations', () => {
  it('63개 도구 모두 표시 이름, 읽기 전용, 파괴 여부, 외부 세계 여부를 적는다', async () => {
    const api = await mockApi(userApi([], {}));
    const local = await connectInProcess(api, { mode: 'local' });
    cleanups.push(local.close);

    const { tools } = (await local.client.listTools()) as unknown as { tools: ListedTool[] };
    assert.equal(tools.length, 63);

    const problems = tools.flatMap((t) => {
      const a = t.annotations ?? {};
      const issues: string[] = [];
      if (!a.title || a.title === t.name || a.title.length > 64) issues.push('title');
      if (typeof a.readOnlyHint !== 'boolean') issues.push('readOnlyHint');
      if (typeof a.destructiveHint !== 'boolean') issues.push('destructiveHint');
      // 사용자의 Jira를 조회하는 resolve_external_issue만 외부 세계에 닿는다
      if (a.openWorldHint !== (t.name === 'resolve_external_issue')) issues.push('openWorldHint');
      if (a.readOnlyHint && a.destructiveHint) issues.push('읽기 전용인데 파괴');
      if (!a.readOnlyHint && typeof a.idempotentHint !== 'boolean') issues.push('idempotentHint');
      return issues.length ? [`${t.name}: ${issues.join(', ')}`] : [];
    });
    assert.deepEqual(problems, []);

    const destructive = (name: string) => tools.find((t) => t.name === name)?.annotations?.destructiveHint;
    assert.equal(destructive('create_task'), false);
    assert.equal(destructive('update_task'), true);
    assert.equal(destructive('delete_task'), true);
    // 새 규칙은 기본으로 켜져 여러 작업을 바꾸고, 새 기본 템플릿은 기존 기본을 해제한다
    assert.equal(destructive('create_automation'), true);
    assert.equal(destructive('create_export_template'), true);
  });
});

describe('주입한 fetch와 remote 안내', () => {
  it('주입한 fetch로 보내고 PAT가 없으면 Authorization을 붙이지 않는다', async () => {
    const seen: Array<{ url: string; headers: Headers }> = [];
    const client = new ToodooriClient({
      apiBase: 'http://internal/api/v1',
      origin: 'http://internal',
      timeoutMs: 1_000,
      maxRetries: 0,
      mode: 'remote',
      fetch: async (input, init) => {
        seen.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response(JSON.stringify({ success: true, data: [{ id: 'P1' }] }), {
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    assert.deepEqual(await client.get('/projects'), [{ id: 'P1' }]);
    assert.equal(seen[0].url, 'http://internal/api/v1/projects');
    assert.equal(seen[0].headers.has('authorization'), false);
  });

  it('remote 오류 안내에 환경변수가 나오지 않는다', async () => {
    const timeout = new ToodooriClient({
      apiBase: 'http://internal/api/v1',
      origin: 'http://internal',
      timeoutMs: 1_000,
      maxRetries: 0,
      mode: 'remote',
      fetch: async () => {
        throw Object.assign(new Error('시간 초과'), { name: 'TimeoutError' });
      },
    });
    await assert.rejects(
      () => timeout.get('/projects'),
      (e: ToodooriApiError) => e.code === 'TIMEOUT' && !e.message.includes('TOODOORI_'),
    );

    const remote401 = hintFor(401, 'INVALID_TOKEN', 'http://internal', 'remote') ?? '';
    assert.ok(remote401.includes('다시 연결'));
    assert.equal(remote401.includes('TOODOORI_'), false);
    assert.ok((hintFor(401, 'INVALID_TOKEN', 'http://x') ?? '').includes('TOODOORI_PAT'), 'local은 그대로');
    assert.ok((hintFor(403, 'DELEGATED_CREDENTIAL_NOT_ALLOWED', 'http://x', 'remote') ?? '').includes('투두리 화면'));
  });
});

describe('HTTP 전송', () => {
  /** 원격 /mcp가 하는 일: 요청마다 서버와 세션 없는 JSON 모드 전송을 새로 만든다 */
  async function post(mock: MockApi, body: unknown): Promise<Response> {
    const { server } = createToodooriMcpServer({
      client: new ToodooriClient({ ...mock.config, pat: undefined, mode: 'remote' }),
      capabilities: ALL_FEATURES,
      mode: 'remote',
    });
    const transport = withSanitizedSchemas(
      new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true }),
    );
    await server.connect(transport);
    try {
      return await transport.handleRequest(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify(body),
        }),
      );
    } finally {
      await server.close();
    }
  }

  it('initialize, tools/list, tools/call이 JSON으로 오가고 스키마에 안전정수 경계가 없다', async () => {
    const api = await mockApi(userApi([{ id: 'AAA111', name: '에이' }], {}));

    const init = await post(api, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
    });
    assert.equal(init.status, 200);
    const initBody = (await init.json()) as { result?: { serverInfo?: { name?: string } } };
    assert.equal(initBody.result?.serverInfo?.name, 'toodoori-mcp');

    const list = await post(api, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listText = await list.text();
    assert.equal(list.status, 200);
    assert.ok(listText.includes('"get_task"'));
    assert.equal(listText.includes('9007199254740991'), false);
    assert.equal(listText.includes('filePath'), false);

    const call = await post(api, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    });
    const callBody = (await call.json()) as { result?: { content?: Array<{ text: string }> } };
    assert.equal(callBody.result?.content?.[0]?.text, '[{"id":"AAA111","name":"에이"}]');
  });
});
