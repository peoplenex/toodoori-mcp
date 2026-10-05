import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { startMockApi, type MockApi } from './helpers/mock-server.js';

const ENTRY = fileURLToPath(new URL('../src/index.ts', import.meta.url));

interface ListedTool {
  name: string;
  inputSchema: unknown;
  annotations?: { title?: string; readOnlyHint?: boolean };
}

interface ToolCallResult {
  content: { type: string; text: string }[];
  isError?: boolean;
}

interface RunningServer {
  call: <T>(method: string, params?: unknown) => Promise<T>;
  stderr: () => string;
  waitForStderr: (needle: string, timeoutMs?: number) => Promise<boolean>;
  kill: () => void;
}

/** MCP 서버를 실제 프로세스로 띄우고 초기화까지 마친다(프로토콜 그대로). */
async function startServer(env: Record<string, string>): Promise<RunningServer> {
  const child: ChildProcessWithoutNullStreams = spawn('node', ['--import', 'tsx', ENTRY], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));

  let buf = '';
  let id = 0;
  const pending = new Map<number, (value: unknown) => void>();
  child.stdout.on('data', (c: Buffer) => {
    buf += c.toString();
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { id?: number; result?: unknown };
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        pending.get(msg.id)?.(msg.result);
        pending.delete(msg.id);
      }
    }
  });

  const call = <T>(method: string, params?: unknown): Promise<T> => {
    const myId = ++id;
    const promise = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} 응답 없음. stderr=${stderr}`)), 20_000);
      pending.set(myId, (value) => {
        clearTimeout(timer);
        resolve(value as T);
      });
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: myId, method, params })}\n`);
    return promise;
  };

  await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '0' },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  const waitForStderr = async (needle: string, timeoutMs = 10_000): Promise<boolean> => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (stderr.includes(needle)) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  };

  return { call, stderr: () => stderr, waitForStderr, kill: () => child.kill() };
}

/** tools/list만 필요할 때 쓰는 짧은 길 */
async function listTools(env: Record<string, string>): Promise<{ tools: ListedTool[]; stderr: string }> {
  const server = await startServer(env);
  const result = await server.call<{ tools: ListedTool[] }>('tools/list');
  const stderr = server.stderr();
  server.kill();
  return { tools: result.tools, stderr };
}

/** 자격을 지정한 프로필을 돌려주는 목 API */
function profileApi(features: Record<string, boolean>): Promise<MockApi> {
  return startMockApi((req) => {
    if (req.url.includes('/user/profile')) {
      return { json: { success: true, user: { email: 'tester@example.com', permissions: { features, limits: {} } } } };
    }
    return { json: { success: true, data: {} } };
  });
}

describe('MCP 서버 tools/list', () => {
  const cleanups: Array<() => Promise<void>> = [];
  after(async () => {
    for (const close of cleanups) await close();
  });

  it('스키마에 안전정수 경계가 남지 않는다', async () => {
    const mock = await profileApi({ attachment: true, automation: true, export: true });
    cleanups.push(mock.close);

    const { tools } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const serialized = JSON.stringify(tools);

    assert.equal(serialized.includes('9007199254740991'), false);
    // 사람이 지정한 경계는 남아야 한다 (priority 1~5)
    assert.ok(serialized.includes('"maximum":5'));
  });

  it('핵심 도구가 등록된다', async () => {
    const mock = await profileApi({ attachment: true, automation: true, export: true });
    cleanups.push(mock.close);

    const { tools } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const names = tools.map((t) => t.name);

    for (const expected of [
      'list_projects',
      'search_all_tasks',
      'get_task',
      'create_task',
      'unarchive_task',
      'restore_tasks',
      'list_retrospectives',
      'create_retrospective',
      'get_project_brief',
      'list_task_relations',
      'get_project_statistics',
    ]) {
      assert.ok(names.includes(expected), `${expected}이 없다`);
    }
  });

  it('모든 도구에 사람이 읽을 표시 이름이 있다', async () => {
    const mock = await profileApi({ attachment: true, automation: true, export: true });
    cleanups.push(mock.close);

    const { tools } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    // title이 없으면 defineTool이 식별자를 그대로 넣는다. 표에서 빠진 도구를 찾는다.
    const missing = tools.filter((t) => !t.annotations?.title || t.annotations.title === t.name).map((t) => t.name);
    assert.deepEqual(missing, [], `표시 이름이 빠진 도구: ${missing.join(', ')}`);
  });

  it('조회 도구에는 읽기 전용 표시가 붙는다', async () => {
    const mock = await profileApi({ attachment: true, automation: true, export: true });
    cleanups.push(mock.close);

    const { tools } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const byName = new Map(tools.map((t) => [t.name, t]));

    for (const name of ['list_projects', 'search_all_tasks', 'get_task', 'list_retrospectives']) {
      assert.equal(byName.get(name)?.annotations?.readOnlyHint, true, `${name}에 readOnlyHint가 없다`);
    }
    // 쓰기 도구도 생략하지 않고 적는다. 생략하면 클라이언트는 destructiveHint를 true로 읽는다.
    assert.equal(byName.get('create_task')?.annotations?.readOnlyHint, false);
    assert.equal((byName.get('create_task')?.annotations as { destructiveHint?: boolean })?.destructiveHint, false);
    assert.equal((byName.get('delete_task')?.annotations as { destructiveHint?: boolean })?.destructiveHint, true);
  });

  it('자격이 없는 기능의 도구는 등록하지 않는다', async () => {
    const mock = await profileApi({ attachment: false, automation: false, export: false });
    cleanups.push(mock.close);

    const { tools } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const names = tools.map((t) => t.name);

    assert.equal(names.includes('upload_task_attachment'), false);
    assert.equal(names.includes('list_automations'), false);
    assert.equal(names.includes('export_tasks'), false);
    // 자격과 무관한 도구는 그대로 있다
    assert.ok(names.includes('search_all_tasks'));
  });

  it('TOODOORI_TOOLSETS로 도구군을 고를 수 있다', async () => {
    const mock = await profileApi({ attachment: true, automation: true, export: true });
    cleanups.push(mock.close);

    const { tools } = await listTools({
      TOODOORI_PAT: 'tdr_pat_test',
      TOODOORI_API_BASE: mock.origin,
      TOODOORI_TOOLSETS: 'core',
    });
    const names = tools.map((t) => t.name);

    assert.ok(names.includes('list_projects'));
    assert.equal(names.includes('list_retrospectives'), false);
    assert.equal(names.includes('get_project_statistics'), false);
  });

  it('projectId를 생략해도 내 프로젝트로 호출한다', async () => {
    const mock = await startMockApi((req) => {
      if (req.url.includes('/user/profile')) {
        return { json: { success: true, user: { email: 't@example.com', permissions: { features: {}, limits: {} } } } };
      }
      if (req.url.endsWith('/api/v1/projects')) {
        return { json: { success: true, data: [{ id: 'UkLWZg', name: '나의 첫 프로젝트' }] } };
      }
      return { json: { success: true, data: [] } };
    });
    cleanups.push(mock.close);

    const server = await startServer({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const result = await server.call<ToolCallResult>('tools/call', {
      name: 'get_project_stages',
      arguments: {},
    });
    server.kill();

    assert.equal(result.isError, undefined, `오류: ${result.content[0]?.text}`);
    // 생략한 projectId가 채워져 실제 경로에 들어갔는지 본다
    assert.ok(
      mock.requests.some((r) => r.url === '/api/v1/projects/UkLWZg/stages'),
      `요청 경로들: ${mock.requests.map((r) => r.url).join(', ')}`,
    );
  });

  it('프로젝트가 여러 개면 어느 것인지 물어보게 한다', async () => {
    const mock = await startMockApi((req) => {
      if (req.url.includes('/user/profile')) {
        return { json: { success: true, user: { email: 't@example.com', permissions: { features: {}, limits: {} } } } };
      }
      if (req.url.endsWith('/api/v1/projects')) {
        return {
          json: {
            success: true,
            data: [
              { id: 'AAA111', name: '일' },
              { id: 'BBB222', name: '이' },
            ],
          },
        };
      }
      return { json: { success: true, data: [] } };
    });
    cleanups.push(mock.close);

    const server = await startServer({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const result = await server.call<ToolCallResult>('tools/call', {
      name: 'get_project_stages',
      arguments: {},
    });
    server.kill();

    assert.equal(result.isError, true);
    assert.ok(result.content[0].text.includes('PROJECT_AMBIGUOUS'));
    assert.ok(result.content[0].text.includes('AAA111'));
  });

  it('새 버전이 있으면 시작 로그와 첫 도구 응답에 한 번 알린다', async () => {
    // 프로필과 레지스트리를 같은 목 서버가 받는다(경로로 구분).
    const mock = await startMockApi((req) => {
      if (req.url.includes('/latest')) return { json: { version: '99.0.0' } };
      if (req.url.includes('/user/profile')) {
        return { json: { success: true, user: { email: 't@example.com', permissions: { features: {}, limits: {} } } } };
      }
      return { json: { success: true, data: [] } };
    });
    cleanups.push(mock.close);

    const server = await startServer({
      TOODOORI_PAT: 'tdr_pat_test',
      TOODOORI_API_BASE: mock.origin,
      TOODOORI_REGISTRY_URL: mock.origin,
      // 캐시가 남아 있으면 요청을 건너뛰므로 이 테스트 전용 캐시를 쓴다
      TMPDIR: join(tmpdir(), `toodoori-update-test-${process.pid}`),
    });

    const logged = await server.waitForStderr('새 버전이 있습니다');
    assert.ok(logged, `시작 로그에 안내가 없다. stderr=${server.stderr()}`);

    const first = await server.call<ToolCallResult>('tools/call', { name: 'list_projects', arguments: {} });
    const second = await server.call<ToolCallResult>('tools/call', { name: 'list_projects', arguments: {} });
    server.kill();

    assert.equal(first.content.length, 2, '첫 응답에 안내 블록이 붙어야 한다');
    assert.ok(first.content[1].text.includes('99.0.0'));
    assert.equal(second.content.length, 1, '두 번째 응답에는 붙지 않아야 한다');
  });

  it('업데이트 확인을 끄면 레지스트리를 부르지 않는다', async () => {
    const mock = await startMockApi((req) => {
      if (req.url.includes('/latest')) return { json: { version: '99.0.0' } };
      return { json: { success: true, data: [] } };
    });
    cleanups.push(mock.close);

    const server = await startServer({
      TOODOORI_PAT: 'tdr_pat_test',
      TOODOORI_API_BASE: mock.origin,
      TOODOORI_REGISTRY_URL: mock.origin,
      TOODOORI_DISABLE_UPDATE_CHECK: '1',
    });
    const result = await server.call<ToolCallResult>('tools/call', { name: 'list_projects', arguments: {} });
    server.kill();

    assert.equal(result.content.length, 1);
    assert.equal(
      mock.requests.some((r) => r.url.includes('/latest')),
      false,
    );
  });

  it('프로필 조회가 실패해도 도구를 다 등록한다', async () => {
    const mock = await startMockApi((req) =>
      req.url.includes('/user/profile')
        ? { status: 403, json: { success: false, error: '스코프 없음', code: 'INSUFFICIENT_SCOPE' } }
        : { json: { success: true, data: {} } },
    );
    cleanups.push(mock.close);

    const { tools, stderr } = await listTools({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const names = tools.map((t) => t.name);

    assert.ok(names.includes('upload_task_attachment'));
    assert.ok(stderr.includes('확인 실패'), '시작 로그에 확인 실패를 남긴다');
  });
});

describe('회고 첨부', () => {
  it('올린 파일을 addAttachments로 회고에 연결한다', async () => {
    const mock = await startMockApi((req) => {
      if (req.url.includes('/user/profile')) {
        return { json: { success: true, user: { email: 't@example.com', permissions: { features: {}, limits: {} } } } };
      }
      if (req.method === 'POST' && req.url === '/api/v1/uploads') {
        return { status: 201, json: { success: true, data: { storageKey: 'uploads/1/a.md', originalName: 'a.md' } } };
      }
      return { json: { success: true, data: { id: 7, attachments: [] } } };
    });

    const server = await startServer({ TOODOORI_PAT: 'tdr_pat_test', TOODOORI_API_BASE: mock.origin });
    const result = await server.call<ToolCallResult>('tools/call', {
      name: 'attach_file_to_retrospective',
      arguments: { retrospectiveId: 7, content: '# 메모', originalName: 'a.md' },
    });
    server.kill();
    await mock.close();

    assert.equal(result.isError, undefined, `오류: ${result.content[0]?.text}`);
    const patch = mock.requests.find((r) => r.method === 'PATCH' && r.url === '/api/v1/retrospectives/7');
    assert.ok(patch, `PATCH가 없다. 요청: ${mock.requests.map((r) => `${r.method} ${r.url}`).join(', ')}`);
    // 서버 PATCH는 addAttachments만 읽는다. attachments로 보내면 조용히 무시돼 연결되지 않는다.
    assert.deepEqual(JSON.parse(patch.body), {
      addAttachments: [{ storageKey: 'uploads/1/a.md', originalName: 'a.md' }],
    });
  });
});
