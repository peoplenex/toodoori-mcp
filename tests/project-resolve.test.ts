import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { ProjectResolver } from '../src/lookup.js';
import { ToodooriClient, type ToodooriApiError } from '../src/client.js';
import { startMockApi } from './helpers/mock-server.js';

/** 프로젝트 목록을 돌려주는 목 API */
function projectsApi(projects: Array<{ id: string; name: string }>) {
  return startMockApi(() => ({ json: { success: true, data: projects } }));
}

describe('ProjectResolver', () => {
  const servers: Array<() => Promise<void>> = [];
  after(async () => {
    for (const close of servers) await close();
  });

  it('프로젝트가 하나면 생략한 값을 채워준다', async () => {
    const mock = await projectsApi([{ id: 'UkLWZg', name: '나의 첫 프로젝트' }]);
    servers.push(mock.close);

    const resolved = await new ProjectResolver(new ToodooriClient(mock.config)).resolve(undefined);
    assert.equal(resolved, 'UkLWZg');
  });

  it('값을 주면 목록을 부르지 않고 그대로 쓴다', async () => {
    const mock = await projectsApi([{ id: 'UkLWZg', name: '나의 첫 프로젝트' }]);
    servers.push(mock.close);

    const resolved = await new ProjectResolver(new ToodooriClient(mock.config)).resolve('OTHER1');
    assert.equal(resolved, 'OTHER1');
    assert.equal(mock.requests.length, 0);
  });

  it('여러 번 불러도 목록은 한 번만 조회한다', async () => {
    const mock = await projectsApi([{ id: 'UkLWZg', name: '나의 첫 프로젝트' }]);
    servers.push(mock.close);

    const resolver = new ProjectResolver(new ToodooriClient(mock.config));
    await resolver.resolve();
    await resolver.resolve();
    await resolver.resolve();

    assert.equal(mock.requests.length, 1);
  });

  it('프로젝트가 여러 개면 고를 수 있는 값과 함께 지정을 요구한다', async () => {
    const mock = await projectsApi([
      { id: 'AAA111', name: '일' },
      { id: 'BBB222', name: '이' },
    ]);
    servers.push(mock.close);

    await assert.rejects(
      () => new ProjectResolver(new ToodooriClient(mock.config)).resolve(),
      (e: ToodooriApiError) => {
        assert.equal(e.code, 'PROJECT_AMBIGUOUS');
        assert.ok(e.message.includes('AAA111(일)'));
        assert.ok(e.message.includes('BBB222(이)'));
        return true;
      },
    );
  });

  it('프로젝트가 없으면 만들라고 알려준다', async () => {
    const mock = await projectsApi([]);
    servers.push(mock.close);

    await assert.rejects(
      () => new ProjectResolver(new ToodooriClient(mock.config)).resolve(),
      (e: ToodooriApiError) => e.code === 'PROJECT_NOT_FOUND',
    );
  });
});
