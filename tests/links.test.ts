import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { LINK_ENRICHERS, isLocalhostOrigin } from '../src/links.js';
import { loadConfig } from '../src/config.js';
import { startMockApi, type MockApi } from './helpers/mock-server.js';
import { connectInProcess } from './helpers/in-process.js';

const WEB = 'https://toodoori.com';

/** enricher를 돌리고 data를 돌려준다(그 자리에서 고친 같은 객체). */
function enrich(name: keyof typeof LINK_ENRICHERS, args: Record<string, unknown>, data: unknown): any {
  return LINK_ENRICHERS[name](WEB, args, data);
}

describe('링크 빌더(enricher) 계약', () => {
  it('작업: 활성은 /project, 보관은 /archive', () => {
    assert.equal(
      enrich('get_task', { projectId: 'P1', taskNumber: 5 }, { projectId: 'P1', taskNumber: 5, archivedAt: null })
        .webUrl,
      'https://toodoori.com/project/P1?task=5',
    );
    assert.equal(
      enrich('get_task', { projectId: 'P1' }, { projectId: 'P1', taskNumber: 5, archivedAt: '2026-01-01T00:00:00Z' })
        .webUrl,
      'https://toodoori.com/archive?projectId=P1&task=5',
    );
  });

  it('작업: projectId가 데이터에 없으면 args로 메운다', () => {
    assert.equal(
      enrich('get_task', { projectId: 'P9', taskNumber: 3 }, { taskNumber: 3 }).webUrl,
      'https://toodoori.com/project/P9?task=3',
    );
  });

  it('작업: 링크 값이 없으면 webUrl을 넣지 않는다', () => {
    assert.equal('webUrl' in enrich('get_task', {}, { title: '번호 없음' }), false);
  });

  it('검색: 행마다 자기 projectId로 붙이고, 없으면 args로 메운다', () => {
    const data = enrich(
      'search_all_tasks',
      { projectId: undefined },
      {
        tasks: [
          { projectId: 'A1', taskNumber: 1, archivedAt: null },
          { projectId: 'B2', taskNumber: 2, archivedAt: '2026-01-01T00:00:00Z' },
        ],
      },
    );
    assert.equal(data.tasks[0].webUrl, 'https://toodoori.com/project/A1?task=1');
    assert.equal(data.tasks[1].webUrl, 'https://toodoori.com/archive?projectId=B2&task=2');

    const scoped = enrich('search_tasks', { projectId: 'P1' }, { tasks: [{ taskNumber: 7, archivedAt: null }] });
    assert.equal(scoped.tasks[0].webUrl, 'https://toodoori.com/project/P1?task=7');
  });

  it('보드·보관함·브리프', () => {
    assert.equal(enrich('get_project_board', { projectId: 'P1' }, {}).webUrl, 'https://toodoori.com/project/P1');
    assert.equal(
      enrich('get_archive_stats', { projectId: 'P1' }, {}).webUrl,
      'https://toodoori.com/archive?projectId=P1',
    );
    assert.equal(enrich('get_project_brief', { projectId: 'P1' }, {}).webUrl, 'https://toodoori.com/project/P1');
    // 브리프가 없으면 data는 null, 링크도 없다
    assert.equal(enrich('get_project_brief', { projectId: 'P1' }, null), null);
  });

  it('통계: kind로 화면이 갈린다', () => {
    assert.equal(
      enrich('get_project_statistics', { projectId: 'P1', kind: 'let-go' }, {}).webUrl,
      'https://toodoori.com/project/P1?view=fabric',
    );
    assert.equal(
      enrich(
        'get_project_statistics',
        { projectId: 'P1', kind: 'daily-history', from: '2026-08-01', to: '2026-08-06' },
        {},
      ).webUrl,
      'https://toodoori.com/project/P1?view=statistics&period=custom&from=2026-08-01&to=2026-08-06',
    );
    assert.equal(
      enrich('get_project_statistics', { projectId: 'P1', kind: 'stage-duration' }, {}).webUrl,
      'https://toodoori.com/project/P1?view=statistics',
    );
  });

  it('하위 프로젝트: data의 인코딩 projectId와 id를 쓴다', () => {
    assert.equal(
      enrich('get_sub_project', { subProjectId: 'S1' }, { id: 'S1', projectId: 'P1' }).webUrl,
      'https://toodoori.com/project/P1?subProjectId=S1&view=full',
    );
    assert.equal('webUrl' in enrich('get_sub_project', { subProjectId: 'S1' }, { id: 'S1' }), false);
  });

  it('회고: 목록은 최상위와 행마다, 상세는 최상위', () => {
    const list = enrich('list_retrospectives', {}, { items: [{ id: 7 }, { id: 8 }], nextCursor: null });
    assert.equal(list.webUrl, 'https://toodoori.com/retrospectives');
    assert.equal(list.items[0].webUrl, 'https://toodoori.com/retrospectives/7');
    assert.equal(list.items[1].webUrl, 'https://toodoori.com/retrospectives/8');
    assert.equal(enrich('get_retrospective', {}, { id: 42 }).webUrl, 'https://toodoori.com/retrospectives/42');
  });

  it('어느 링크에도 /en 접두사를 붙이지 않는다', () => {
    const urls = [
      enrich('get_task', { projectId: 'P1', taskNumber: 1 }, { projectId: 'P1', taskNumber: 1 }).webUrl,
      enrich('get_retrospective', {}, { id: 1 }).webUrl,
      enrich('get_project_board', { projectId: 'P1' }, {}).webUrl,
    ];
    for (const u of urls) assert.equal(u.includes('/en/'), false);
  });

  it('1-3절 도구가 모두 enricher 표에 있다', () => {
    const expected = [
      'get_task',
      'search_tasks',
      'search_all_tasks',
      'get_project_board',
      'get_archive_stats',
      'get_project_statistics',
      'list_retrospectives',
      'get_retrospective',
      'get_sub_project',
      'get_project_brief',
    ];
    for (const name of expected) assert.ok(name in LINK_ENRICHERS, `${name} 누락`);
  });
});

describe('isLocalhostOrigin', () => {
  it('로컬 주소는 true', () => {
    for (const o of ['http://localhost:3100', 'http://127.0.0.1:3100', 'http://[::1]:3100']) {
      assert.equal(isLocalhostOrigin(o), true, o);
    }
  });
  it('운영 주소와 깨진 값은 false', () => {
    assert.equal(isLocalhostOrigin('https://api.toodoori.com'), false);
    assert.equal(isLocalhostOrigin('https://toodoori.com'), false);
    assert.equal(isLocalhostOrigin('not a url'), false);
  });
});

describe('config webBase', () => {
  const saved = {
    pat: process.env.TOODOORI_PAT,
    web: process.env.TOODOORI_WEB_BASE,
    api: process.env.TOODOORI_API_BASE,
  };
  after(() => {
    process.env.TOODOORI_PAT = saved.pat;
    process.env.TOODOORI_WEB_BASE = saved.web;
    process.env.TOODOORI_API_BASE = saved.api;
  });

  it('끝의 /를 지우고, 미지정이면 운영 기본값', () => {
    process.env.TOODOORI_PAT = 'tdr_pat_x';
    process.env.TOODOORI_WEB_BASE = 'https://toodoori.com/';
    assert.equal(loadConfig().webBase, 'https://toodoori.com');
    delete process.env.TOODOORI_WEB_BASE;
    assert.equal(loadConfig().webBase, 'https://toodoori.com');
  });
});

describe('서버 통합: webUrl, instructions, 프롬프트', () => {
  let mock: MockApi;
  const handler = (req: { url: string }) => {
    const url = req.url;
    if (url.startsWith('/api/v1/retrospectives/7')) return { json: { success: true, data: { id: 7, title: 't' } } };
    if (url.startsWith('/api/v1/retrospectives'))
      return { json: { success: true, data: { items: [{ id: 7 }, { id: 8 }], nextCursor: null } } };
    if (url.includes('/tasks/5/full'))
      return { json: { success: true, data: { projectId: 'P1', taskNumber: 5, archivedAt: null, title: 'x' } } };
    return { json: { success: true, data: {} } };
  };

  after(async () => {
    await mock?.close();
  });

  it('webBase를 주면 결과에 계약 형식 webUrl이 실린다', async () => {
    mock = await startMockApi(handler);
    const c = await connectInProcess(mock, { webBase: WEB });
    try {
      const task = JSON.parse((await c.call('get_task', { projectId: 'P1', taskNumber: 5 })).content[0].text);
      assert.equal(task.webUrl, 'https://toodoori.com/project/P1?task=5');

      const detail = JSON.parse((await c.call('get_retrospective', { retrospectiveId: 7 })).content[0].text);
      assert.equal(detail.webUrl, 'https://toodoori.com/retrospectives/7');

      const list = JSON.parse((await c.call('list_retrospectives', {})).content[0].text);
      assert.equal(list.webUrl, 'https://toodoori.com/retrospectives');
      assert.equal(list.items[0].webUrl, 'https://toodoori.com/retrospectives/7');

      // 블록 수는 늘지 않는다(remote는 알림 블록도 없다)
      assert.equal((await c.call('get_retrospective', { retrospectiveId: 7 })).content.length, 1);
    } finally {
      await c.close();
    }
  });

  it('webBase가 없으면(로컬 등) webUrl을 싣지 않는다', async () => {
    const c = await connectInProcess(mock);
    try {
      const detail = JSON.parse((await c.call('get_retrospective', { retrospectiveId: 7 })).content[0].text);
      assert.equal('webUrl' in detail, false);
    } finally {
      await c.close();
    }
  });

  it('initialize instructions에 제품 사용 관례와 webUrl 안내가 있다', async () => {
    const c = await connectInProcess(mock, { webBase: WEB });
    try {
      const instructions = c.client.getInstructions() ?? '';
      assert.ok(instructions.includes('제품 사용 관례'));
      assert.ok(instructions.includes('webUrl'));
      assert.ok(instructions.includes('사용자가 고릅니다'));
    } finally {
      await c.close();
    }
  });

  it('프롬프트는 순서를 대신 정하는 옛 지시를 더는 담지 않는다', async () => {
    const c = await connectInProcess(mock, { webBase: WEB });
    try {
      const today = (await c.client.getPrompt({ name: 'today_briefing' })).messages[0].content.text as string;
      assert.equal(today.includes('3~5개로 추린'), false);
      assert.ok(today.includes('내가 고른다'));

      const retro = (await c.client.getPrompt({ name: 'write_retrospective' })).messages[0].content.text as string;
      assert.equal(retro.includes('묶이는 주제와 눈에 띄는 변화를 먼저 짚는다'), false);

      const plan = (await c.client.getPrompt({ name: 'plan_project' })).messages[0].content.text as string;
      assert.equal(plan.includes('제안한다'), false);
      assert.ok(plan.includes('후보'));
    } finally {
      await c.close();
    }
  });
});
