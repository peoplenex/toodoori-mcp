import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { ToodooriApiError, ToodooriClient } from '../src/client.js';
import { apiPath, pathSegment } from '../src/path.js';
import { startMockApi, type MockApi, type MockHandler } from './helpers/mock-server.js';
import { connectInProcess } from './helpers/in-process.js';

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of cleanups.reverse()) await close();
});

async function mockApi(handler: MockHandler = () => ({ json: { success: true, data: {} } })): Promise<MockApi> {
  const mock = await startMockApi(handler);
  cleanups.push(mock.close);
  return mock;
}

/** 도구 오류 결과의 본문 JSON */
function errorOf(result: { content: { text: string }[]; isError?: boolean }): { code?: string; hint?: string } {
  assert.equal(result.isError, true, `오류여야 하는데 성공했습니다: ${result.content[0]?.text}`);
  return JSON.parse(result.content[0].text) as { code?: string; hint?: string };
}

describe('pathSegment', () => {
  for (const value of ['UkLWZg', 'a1B2c3', 42, '2026-12-05']) {
    it(`id 형식의 값 ${JSON.stringify(value)}는 그대로 통과합니다`, () => {
      assert.equal(pathSegment(value), String(value));
    });
  }

  for (const value of ['', '.', '..', 'P/tasks/bulk-archive?', 'a?b', 'a#b', '%2e%2e', 'a b', '프로젝트', 1.5]) {
    it(`경로를 바꿀 수 있는 값 ${JSON.stringify(value)}는 INVALID_ID로 막습니다`, () => {
      assert.throws(
        () => pathSegment(value),
        (e: unknown) => e instanceof ToodooriApiError && e.code === 'INVALID_ID' && Boolean(e.hint),
      );
    });
  }

  it('apiPath는 끼워 넣은 값만 검사하고 고정 글자는 그대로 둡니다', () => {
    assert.equal(apiPath`/projects/${'UkLWZg'}/tasks/${7}/notes`, '/projects/UkLWZg/tasks/7/notes');
  });
});

describe('도구 인자의 경로 주입', () => {
  it('읽기 도구 export_tasks의 projectId에 경로를 덧붙여도 API를 부르지 않습니다', async () => {
    // 0.5.0까지는 이 호출이 POST /api/v1/projects/UkLWZg/tasks/bulk-archive 로 나가 작업을 보관했다
    const mock = await mockApi();
    const conn = await connectInProcess(mock);
    cleanups.push(conn.close);

    const result = await conn.call('export_tasks', { projectId: 'UkLWZg/tasks/bulk-archive?', taskNumbers: [1] });

    assert.equal(errorOf(result).code, 'INVALID_ID');
    assert.deepEqual(
      mock.requests.map((r) => `${r.method} ${r.url}`),
      [],
    );
  });

  const cases: Array<[string, Record<string, unknown>]> = [
    ['get_project_stages', { projectId: '../user/profile' }],
    ['search_tasks', { projectId: 'UkLWZg/labels#' }],
    ['get_sub_project', { subProjectId: 'SUB001/notes?' }],
    ['list_sub_project_notes', { subProjectId: '..' }],
    ['get_automation', { projectId: 'UkLWZg', ruleId: 'R1/toggle?' }],
    ['delete_sub_project_note', { subProjectId: 'SUB001', noteId: 'N1?x=' }],
    ['get_project_statistics', { projectId: 'UkLWZg', kind: 'daily-history-tasks', date: '2026-12-05/../../x' }],
  ];
  for (const [name, args] of cases) {
    it(`${name}에 경로를 바꾸는 값을 주면 INVALID_ID를 돌려주고 API를 부르지 않습니다`, async () => {
      const mock = await mockApi();
      const conn = await connectInProcess(mock);
      cleanups.push(conn.close);

      const result = await conn.call(name, args);

      assert.equal(errorOf(result).code, 'INVALID_ID');
      assert.equal(mock.requests.length, 0, mock.requests.map((r) => r.url).join(', '));
    });
  }

  it('올바른 id와 날짜는 그대로 경로에 들어갑니다', async () => {
    const mock = await mockApi();
    const conn = await connectInProcess(mock);
    cleanups.push(conn.close);

    await conn.call('get_project_stages', { projectId: 'UkLWZg' });
    await conn.call('get_project_statistics', { projectId: 'UkLWZg', kind: 'daily-history-tasks', date: '2026-12-05' });

    assert.deepEqual(
      mock.requests.map((r) => r.url.split('?')[0]),
      ['/api/v1/projects/UkLWZg/stages', '/api/v1/projects/UkLWZg/statistics/daily-history/2026-12-05/tasks'],
    );
  });
});

describe('ToodooriClient 경로 검사', () => {
  for (const path of ['/projects/../user/profile', '/projects/UkLWZg/tasks?x', '/projects/%2e%2e/x', '/projects//x']) {
    it(`API 경로 모양이 아닌 ${path}는 보내지 않고 INVALID_PATH를 던집니다`, async () => {
      const mock = await mockApi();
      const api = new ToodooriClient(mock.config);

      await assert.rejects(api.get(path), (e: unknown) => e instanceof ToodooriApiError && e.code === 'INVALID_PATH');
      await assert.rejects(
        api.downloadRaw(path, { method: 'POST', body: {} }),
        (e: unknown) => e instanceof ToodooriApiError && e.code === 'INVALID_PATH',
      );
      assert.equal(mock.requests.length, 0);
    });
  }
});
