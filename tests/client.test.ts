import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { computeIdempotencyKey, ToodooriApiError, ToodooriClient } from '../src/client.js';
import { startMockApi } from './helpers/mock-server.js';

describe('computeIdempotencyKey', () => {
  const now = 1_770_000_000_000;

  it('같은 요청이면 같은 키', () => {
    const a = computeIdempotencyKey('POST', '/tasks', { title: 'a', stageId: 1 }, now);
    const b = computeIdempotencyKey('POST', '/tasks', { stageId: 1, title: 'a' }, now);
    assert.equal(a, b);
  });

  it('본문이 다르면 다른 키', () => {
    const a = computeIdempotencyKey('POST', '/tasks', { title: 'a' }, now);
    const b = computeIdempotencyKey('POST', '/tasks', { title: 'b' }, now);
    assert.notEqual(a, b);
  });

  it('경로가 다르면 다른 키', () => {
    const a = computeIdempotencyKey('POST', '/tasks', { title: 'a' }, now);
    const b = computeIdempotencyKey('POST', '/notes', { title: 'a' }, now);
    assert.notEqual(a, b);
  });

  it('2분이 지나면 새 키(같은 요청을 일부러 또 만들 수 있어야 한다)', () => {
    const a = computeIdempotencyKey('POST', '/tasks', { title: 'a' }, now);
    const b = computeIdempotencyKey('POST', '/tasks', { title: 'a' }, now + 130_000);
    assert.notEqual(a, b);
  });
});

describe('ToodooriClient', () => {
  const servers: Array<() => Promise<void>> = [];
  after(async () => {
    for (const close of servers) await close();
  });

  it('성공 엔벨로프의 data를 벗겨서 준다', async () => {
    const mock = await startMockApi(() => ({ json: { success: true, data: { id: 7 } } }));
    servers.push(mock.close);

    const result = await new ToodooriClient(mock.config).get<{ id: number }>('/projects');
    assert.deepEqual(result, { id: 7 });
  });

  it('변경 요청에 멱등성 키를 자동으로 붙인다', async () => {
    const mock = await startMockApi(() => ({ json: { success: true, data: {} } }));
    servers.push(mock.close);

    const api = new ToodooriClient(mock.config);
    await api.post('/tasks', { title: '가' });
    await api.get('/tasks');

    assert.ok(mock.requests[0].headers['idempotency-key'], 'POST에는 키가 붙어야 한다');
    assert.equal(mock.requests[1].headers['idempotency-key'], undefined, 'GET에는 붙지 않는다');
  });

  it('같은 변경 요청을 두 번 보내면 같은 키가 나간다', async () => {
    const mock = await startMockApi(() => ({ json: { success: true, data: {} } }));
    servers.push(mock.close);

    const api = new ToodooriClient(mock.config);
    await api.post('/tasks', { title: '가' });
    await api.post('/tasks', { title: '가' });

    assert.equal(mock.requests[0].headers['idempotency-key'], mock.requests[1].headers['idempotency-key']);
  });

  it('서버가 이전 응답을 재생하면 _replayed를 남긴다', async () => {
    const mock = await startMockApi(() => ({
      json: { success: true, data: { id: 9 } },
      headers: { 'idempotent-replayed': 'true' },
    }));
    servers.push(mock.close);

    const result = await new ToodooriClient(mock.config).post<{ id: number; _replayed?: boolean }>('/x', {});
    assert.equal(result._replayed, true);
  });

  it('5xx는 다시 시도하고 성공하면 결과를 준다', async () => {
    const mock = await startMockApi((_req, i) =>
      i < 2 ? { status: 500, json: { success: false, error: '일시 오류' } } : { json: { success: true, data: 'ok' } },
    );
    servers.push(mock.close);

    const result = await new ToodooriClient(mock.config).get('/flaky');
    assert.equal(result, 'ok');
    assert.equal(mock.requests.length, 3);
  });

  it('4xx는 다시 시도하지 않는다', async () => {
    const mock = await startMockApi(() => ({ status: 400, json: { success: false, error: '잘못됨', code: 'BAD' } }));
    servers.push(mock.close);

    await assert.rejects(
      () => new ToodooriClient(mock.config).get('/bad'),
      (e: ToodooriApiError) => e.code === 'BAD',
    );
    assert.equal(mock.requests.length, 1);
  });

  it('응답이 없으면 타임아웃으로 끊고 재시도 횟수만큼만 보낸다', async () => {
    const mock = await startMockApi(() => ({ hang: true }));
    servers.push(mock.close);

    const api = new ToodooriClient({ ...mock.config, timeoutMs: 200, maxRetries: 1 });
    await assert.rejects(
      () => api.get('/slow'),
      (e: ToodooriApiError) => e.code === 'TIMEOUT',
    );
    assert.equal(mock.requests.length, 2);
  });

  it('401에는 토큰 재발급 안내를 붙인다', async () => {
    const mock = await startMockApi(() => ({
      status: 401,
      json: { success: false, error: '유효하지 않거나 만료된 액세스 토큰입니다.', code: 'INVALID_TOKEN' },
    }));
    servers.push(mock.close);

    await assert.rejects(
      () => new ToodooriClient(mock.config).get('/projects'),
      (e: ToodooriApiError) => Boolean(e.hint?.includes('토큰을 다시 발급')),
    );
  });

  it('자격 부족(UPGRADE_REQUIRED)에는 자격 기능이라는 안내를 붙인다', async () => {
    const mock = await startMockApi(() => ({
      status: 403,
      json: { success: false, error: '업그레이드가 필요합니다.', code: 'UPGRADE_REQUIRED' },
    }));
    servers.push(mock.close);

    await assert.rejects(
      () => new ToodooriClient(mock.config).get('/x'),
      (e: ToodooriApiError) => Boolean(e.hint?.includes('자격')),
    );
  });
});

describe('서버 오류 안내', () => {
  const cleanupsForErrors: Array<() => Promise<void>> = [];
  after(async () => {
    for (const close of cleanupsForErrors) await close();
  });

  const internalError = () => ({
    status: 500,
    json: { success: false, error: 'Internal Server Error', code: 'INTERNAL_SERVER_ERROR' },
  });

  it('500의 "Internal Server Error"를 어떤 요청이 실패했는지로 바꾸고 다음 행동을 붙입니다', async () => {
    const mock = await startMockApi(internalError);
    cleanupsForErrors.push(mock.close);
    const api = new ToodooriClient({ ...mock.config, maxRetries: 0 });

    await assert.rejects(api.get('/projects'), (e: unknown) => {
      assert.ok(e instanceof ToodooriApiError);
      assert.equal(e.status, 500);
      assert.match(e.message, /HTTP 500, GET \/projects/);
      assert.match(e.hint ?? '', /다시 시도/);
      assert.match(e.hint ?? '', /문의/);
      return true;
    });
  });

  it('내보내기와 첨부 읽기(downloadRaw)의 오류에도 안내를 붙입니다', async () => {
    const mock = await startMockApi((req) =>
      req.url.endsWith('/export')
        ? internalError()
        : { status: 404, json: { success: false, error: '첨부가 없습니다', code: 'NOT_FOUND' } },
    );
    cleanupsForErrors.push(mock.close);
    const api = new ToodooriClient(mock.config);

    await assert.rejects(
      api.downloadRaw('/projects/UkLWZg/tasks/export', { method: 'POST', body: {} }),
      (e: unknown) => {
        assert.ok(e instanceof ToodooriApiError);
        assert.match(e.message, /HTTP 500, POST \/projects\/UkLWZg\/tasks\/export/);
        assert.match(e.hint ?? '', /다시 시도/);
        return true;
      },
    );
    await assert.rejects(api.downloadRaw('/projects/UkLWZg/tasks/1/attachments/9/download'), (e: unknown) => {
      assert.ok(e instanceof ToodooriApiError);
      assert.equal(e.message, '첨부가 없습니다');
      assert.match(e.hint ?? '', /id가 맞는지/);
      return true;
    });
  });
});
