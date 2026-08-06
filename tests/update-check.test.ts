import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkForUpdate, compareVersions, updateMessage } from '../src/update-check.js';
import { setPendingNotice, takePendingNotice } from '../src/notice.js';
import { run } from '../src/result.js';
import { startMockApi } from './helpers/mock-server.js';

const PKG = '@peoplenexteam/toodoori-mcp';

/** 테스트마다 다른 캐시 파일을 쓴다(서로 간섭하지 않도록) */
let seq = 0;
const cachePaths: string[] = [];
function nextCachePath(): string {
  const path = join(tmpdir(), `toodoori-mcp-test-cache-${process.pid}-${seq++}.json`);
  cachePaths.push(path);
  return path;
}

describe('compareVersions', () => {
  const cases: Array<[string, string, -1 | 0 | 1]> = [
    ['0.3.0', '0.3.0', 0],
    ['0.3.0', '0.3.1', -1],
    ['0.3.1', '0.3.0', 1],
    ['0.3.0', '0.4.0', -1],
    ['0.9.0', '1.0.0', -1],
    ['1.0.0', '0.9.9', 1],
    ['1.2', '1.2.0', 0],
    ['v1.2.3', '1.2.3', 0],
    // 프리릴리스는 정식판보다 낮다
    ['1.0.0-beta.1', '1.0.0', -1],
    ['1.0.0', '1.0.0-beta.1', 1],
    ['1.0.0-alpha', '1.0.0-beta', -1],
    // 숫자로 못 읽는 조각은 0으로 본다
    ['1.x.0', '1.0.0', 0],
  ];

  for (const [a, b, expected] of cases) {
    it(`${a} vs ${b} = ${expected}`, () => {
      assert.equal(compareVersions(a, b), expected);
    });
  }
});

describe('checkForUpdate', () => {
  const servers: Array<() => Promise<void>> = [];
  after(async () => {
    for (const close of servers) await close();
    for (const path of cachePaths) await rm(path, { force: true });
  });

  it('새 버전이 있으면 현재·최신을 알려준다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '0.4.0' } }));
    servers.push(mock.close);

    const update = await checkForUpdate({
      registry: mock.origin,
      cachePath: nextCachePath(),
      currentVersion: '0.3.0',
      packageName: PKG,
    });

    assert.deepEqual(update, { current: '0.3.0', latest: '0.4.0' });
    // 스코프 패키지 경로가 인코딩돼 나가야 한다
    assert.ok(mock.requests[0].url.includes('%2F'), `요청 경로: ${mock.requests[0].url}`);
  });

  it('같은 버전이면 알리지 않는다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '0.3.0' } }));
    servers.push(mock.close);

    const update = await checkForUpdate({
      registry: mock.origin,
      cachePath: nextCachePath(),
      currentVersion: '0.3.0',
      packageName: PKG,
    });
    assert.equal(update, null);
  });

  it('내 버전이 더 높으면(로컬 개발 중) 알리지 않는다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '0.3.0' } }));
    servers.push(mock.close);

    const update = await checkForUpdate({
      registry: mock.origin,
      cachePath: nextCachePath(),
      currentVersion: '0.4.0',
      packageName: PKG,
    });
    assert.equal(update, null);
  });

  it('한 번 확인하면 캐시를 쓰고 레지스트리를 다시 부르지 않는다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '0.4.0' } }));
    servers.push(mock.close);
    const cachePath = nextCachePath();
    const opts = { registry: mock.origin, cachePath, currentVersion: '0.3.0', packageName: PKG };

    await checkForUpdate(opts);
    await checkForUpdate(opts);
    await checkForUpdate(opts);

    assert.equal(mock.requests.length, 1);
  });

  it('force면 캐시를 건너뛴다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '0.4.0' } }));
    servers.push(mock.close);
    const cachePath = nextCachePath();
    const opts = { registry: mock.origin, cachePath, currentVersion: '0.3.0', packageName: PKG };

    await checkForUpdate(opts);
    await checkForUpdate({ ...opts, force: true });

    assert.equal(mock.requests.length, 2);
  });

  it('레지스트리가 실패하면 조용히 넘어간다', async () => {
    const mock = await startMockApi(() => ({ status: 500, json: { error: 'nope' } }));
    servers.push(mock.close);

    const update = await checkForUpdate({
      registry: mock.origin,
      cachePath: nextCachePath(),
      currentVersion: '0.3.0',
      packageName: PKG,
    });
    assert.equal(update, null);
  });

  it('레지스트리에 닿지 못해도 조용히 넘어간다', async () => {
    const update = await checkForUpdate({
      registry: 'http://127.0.0.1:1',
      cachePath: nextCachePath(),
      currentVersion: '0.3.0',
      packageName: PKG,
    });
    assert.equal(update, null);
  });

  it('TOODOORI_DISABLE_UPDATE_CHECK=1이면 요청조차 하지 않는다', async () => {
    const mock = await startMockApi(() => ({ json: { version: '9.9.9' } }));
    servers.push(mock.close);

    process.env.TOODOORI_DISABLE_UPDATE_CHECK = '1';
    try {
      const update = await checkForUpdate({
        registry: mock.origin,
        cachePath: nextCachePath(),
        currentVersion: '0.3.0',
        packageName: PKG,
      });
      assert.equal(update, null);
      assert.equal(mock.requests.length, 0);
    } finally {
      delete process.env.TOODOORI_DISABLE_UPDATE_CHECK;
    }
  });
});

describe('updateMessage', () => {
  it('두 버전과 재시작 방법을 담는다', () => {
    const message = updateMessage({ current: '0.3.0', latest: '0.4.0' }, PKG);
    assert.ok(message.includes('0.3.0'));
    assert.ok(message.includes('0.4.0'));
    assert.ok(message.includes('재시작'));
    assert.ok(message.includes(`${PKG}@latest`));
  });
});

describe('알림 전달', () => {
  it('첫 도구 응답에 한 번만 붙는다', async () => {
    takePendingNotice(); // 앞선 테스트가 남긴 것이 있으면 비운다
    setPendingNotice('새 버전 안내');

    const first = await run(async () => ({ ok: true }));
    const second = await run(async () => ({ ok: true }));

    assert.equal(first.content.length, 2);
    assert.equal(first.content[0].text, '{"ok":true}');
    assert.equal(first.content[1].text, '새 버전 안내');
    assert.equal(second.content.length, 1);
  });

  it('오류 응답에도 붙는다', async () => {
    setPendingNotice('새 버전 안내');
    const result = await run(async () => {
      throw new Error('실패');
    });

    assert.equal(result.isError, true);
    assert.equal(result.content.length, 2);
    assert.equal(result.content[1].text, '새 버전 안내');
  });
});
