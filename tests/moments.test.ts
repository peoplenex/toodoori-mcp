import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { toMomentView } from '../src/tools/moments.js';
import { startMockApi, type MockApi, type MockHandler, type RecordedRequest } from './helpers/mock-server.js';
import { connectInProcess, type Connected } from './helpers/in-process.js';

interface ListedTool {
  name: string;
  description?: string;
  inputSchema: { properties?: Record<string, { description?: string }>; required?: string[] };
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

const cleanups: Array<() => Promise<void>> = [];
after(async () => {
  for (const close of cleanups.reverse()) await close();
});

async function connect(handler: MockHandler, mode: 'local' | 'remote' = 'remote'): Promise<[MockApi, Connected]> {
  const mock = await startMockApi(handler);
  cleanups.push(mock.close);
  const c = await connectInProcess(mock, { mode });
  cleanups.push(c.close);
  return [mock, c];
}

const parse = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

/** 서버가 PAT에 돌려주는 모양 그대로의 기록(체력, 기분, 작성 주체 포함) */
const serverMoment = (id: number, body: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  deleted: false,
  body,
  energy: 70,
  mood: 30,
  recordedAt: '2026-12-11T00:30:00.000Z',
  revision: 1,
  createdAt: '2026-12-11T00:30:00.000Z',
  updatedAt: '2026-12-11T00:30:00.000Z',
  createdBy: { kind: 'pat', label: 'my token', channel: 'api' },
  updatedBy: null,
  ...extra,
});

const scopeDenied = {
  status: 403,
  json: { success: false, error: '토큰에 필요한 권한(스코프)이 없습니다', code: 'INSUFFICIENT_SCOPE' },
};

describe('toMomentView', () => {
  it('글과 남긴 시각, id만 남기고 체력, 기분, 작성 주체는 버립니다', () => {
    assert.deepEqual(toMomentView(serverMoment(1, '산책')), {
      id: 1,
      text: '산책',
      recordedAt: '2026-12-11T00:30:00.000Z',
    });
  });

  it('지운 기록과 글 없는 기록은 null입니다', () => {
    assert.equal(toMomentView({ id: 2, deleted: true, recordedAt: '2026-12-11T00:30:00.000Z' }), null);
    assert.equal(toMomentView(serverMoment(3, null)), null);
    assert.equal(toMomentView(undefined), null);
  });
});

describe('도구 정의', () => {
  it('create_moment 입력은 body와 recordedAt뿐이고, 두 도구 설명에 피해야 할 말이 없습니다', async () => {
    const [, c] = await connect(() => ({ json: { success: true, data: [] } }));
    const { tools } = (await c.client.listTools()) as unknown as { tools: ListedTool[] };
    const create = tools.find((t) => t.name === 'create_moment');
    const list = tools.find((t) => t.name === 'list_moments');

    assert.ok(create && list);
    assert.deepEqual(Object.keys(create.inputSchema.properties ?? {}).sort(), ['body', 'recordedAt']);
    assert.deepEqual(create.inputSchema.required, ['body']);
    assert.equal(list.annotations?.readOnlyHint, true);
    assert.equal(create.annotations?.readOnlyHint, false);
    assert.equal(create.annotations?.destructiveHint, false);

    const texts = [create, list].flatMap((t) => [
      t.description ?? '',
      ...Object.values(t.inputSchema.properties ?? {}).map((p) => p.description ?? ''),
    ]);
    const banned = ['mood journal', '감정 일기', 'health', '건강', '기분 분석', '추세', '패턴', 'trend', 'pattern'];
    for (const word of banned) {
      assert.equal(
        texts.some((t) => t.toLowerCase().includes(word)),
        false,
        word,
      );
    }
  });

  it('읽기만 허용된 연결에는 list_moments만 등록됩니다', async () => {
    const mock = await startMockApi(() => ({ json: { success: true, data: [] } }));
    cleanups.push(mock.close);
    const reader = await connectInProcess(mock, { readOnly: true });
    cleanups.push(reader.close);

    const { tools } = (await reader.client.listTools()) as unknown as { tools: ListedTool[] };
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('list_moments'));
    assert.equal(names.includes('create_moment'), false);
  });
});

describe('list_moments', () => {
  it('쿼리를 그대로 넘기고, 체력, 기분, 작성 주체, 지운 기록, 글 없는 기록은 결과에 싣지 않습니다', async () => {
    const [mock, c] = await connect(() => ({
      json: {
        success: true,
        data: {
          items: [
            serverMoment(1, '오후 산책'),
            serverMoment(2, null),
            { id: 3, deleted: true, recordedAt: '2026-12-11T00:10:00.000Z' },
          ],
          nextCursor: 'next-1',
        },
      },
    }));

    const result = await c.call('list_moments', {
      from: '2026-12-11T00:00:00+09:00',
      to: '2026-12-12T00:00:00+09:00',
      order: 'asc',
      limit: 10,
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(parse(result), {
      items: [{ id: 1, text: '오후 산책', recordedAt: '2026-12-11T00:30:00.000Z' }],
      nextCursor: 'next-1',
    });
    const text = result.content[0].text;
    for (const leaked of ['energy', 'mood', 'createdBy', 'my token'])
      assert.equal(text.includes(leaked), false, leaked);
    const url = new URL(mock.requests[0].url, 'http://x');
    assert.equal(url.pathname, '/api/v1/moments');
    assert.equal(url.searchParams.get('from'), '2026-12-11T00:00:00+09:00');
    assert.equal(url.searchParams.get('order'), 'asc');
    assert.equal(url.searchParams.get('limit'), '10');
  });

  it("권한이 없으면 '지금' 권한이 없다는 안내와 다시 연결하는 법을 붙입니다", async () => {
    const [, c] = await connect(() => scopeDenied);

    const result = await c.call('list_moments', {});

    assert.equal(result.isError, true);
    const error = parse(result);
    assert.equal(error.code, 'INSUFFICIENT_SCOPE');
    assert.ok(error.hint.includes("이 연결에는 '지금' 권한이 없습니다"));
    assert.ok(error.hint.includes('choose Include Moments on the consent screen'));
  });
});

describe('create_moment', () => {
  /** 받은 본문을 그대로 기록으로 돌려주는 서버. 같은 clientKey가 다시 오면 처음 기록을 돌려준다 */
  function createApi(): MockHandler {
    const byKey = new Map<string, number>();
    return (req: RecordedRequest) => {
      if (req.method !== 'POST') return { json: { success: true, data: { items: [], nextCursor: null } } };
      const sent = JSON.parse(req.body) as { clientKey: string; body: string };
      const existing = byKey.get(sent.clientKey);
      const id = existing ?? byKey.size + 1;
      byKey.set(sent.clientKey, id);
      return {
        status: existing ? 200 : 201,
        json: { success: true, data: { moment: serverMoment(id, sent.body), created: !existing } },
      };
    };
  }

  it('clientKey를 만들어 body, recordedAt과 함께 보내고, 체력과 기분은 보내지도 돌려주지도 않습니다', async () => {
    const [mock, c] = await connect(createApi());

    const result = await c.call('create_moment', { body: '오후 산책', recordedAt: '2026-12-11T09:30:00+09:00' });

    assert.deepEqual(parse(result), {
      created: true,
      moment: { id: 1, text: '오후 산책', recordedAt: '2026-12-11T00:30:00.000Z' },
    });
    const sent = mock.requests[0];
    const body = JSON.parse(sent.body) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['body', 'clientKey', 'recordedAt']);
    assert.match(String(body.clientKey), /^[A-Za-z0-9_-]{1,64}$/);
    assert.equal(sent.headers['idempotency-key'], undefined);
    for (const leaked of ['energy', 'mood', 'createdBy']) assert.equal(result.content[0].text.includes(leaked), false);
  });

  it('같은 내용을 곧바로 다시 부르면 같은 clientKey라 처음 기록을 돌려받습니다(created false)', async () => {
    const [mock, c] = await connect(createApi());

    await c.call('create_moment', { body: '같은 글' });
    const again = parse(await c.call('create_moment', { body: '같은 글' }));

    assert.equal(again.created, false);
    assert.equal(again.moment.id, 1);
    const keys = mock.requests.map((r) => (JSON.parse(r.body) as { clientKey: string }).clientKey);
    assert.equal(keys[0], keys[1]);
  });

  it('돌려받은 기록이 지워져 있으면 그 기록을 넘기지 않습니다', async () => {
    const [, c] = await connect(() => ({
      json: {
        success: true,
        data: { moment: { id: 9, deleted: true, recordedAt: '2026-12-11T00:30:00.000Z' }, created: false },
      },
    }));

    const result = parse(await c.call('create_moment', { body: '지운 글' }));

    assert.equal(result.created, false);
    assert.equal(result.moment, null);
  });

  it('읽기는 되는데 남기기가 막히면 읽기만 허용한 연결이라는 안내를 붙입니다', async () => {
    const [, c] = await connect((req) =>
      req.method === 'POST' ? scopeDenied : { json: { success: true, data: { items: [], nextCursor: null } } },
    );

    const error = parse(await c.call('create_moment', { body: '남기려던 글' }));

    assert.equal(error.code, 'INSUFFICIENT_SCOPE');
    assert.ok(error.hint.startsWith('읽기만 허용한 연결이라 남길 수 없습니다.'));
    assert.ok(error.hint.includes("This connection only allows reading, so it can't leave Moments."));
  });

  it("읽기도 막히면 '지금' 권한이 없다는 안내를 붙입니다", async () => {
    const [, c] = await connect(() => scopeDenied);

    const error = parse(await c.call('create_moment', { body: '남기려던 글' }));

    assert.ok(error.hint.includes("이 연결에는 '지금' 권한이 없습니다"));
  });

  it('local 모드 안내는 토큰을 다시 발급하는 법을 알립니다', async () => {
    const [, c] = await connect(() => scopeDenied, 'local');

    const error = parse(await c.call('create_moment', { body: '남기려던 글' }));

    assert.ok(error.hint.includes('TOODOORI_PAT'));
    assert.equal(error.hint.includes('동의 화면'), false);
  });

  it('오류 결과에 보낸 글을 다시 싣지 않습니다', async () => {
    const [, c] = await connect(() => ({
      status: 400,
      json: { success: false, error: '본문, 체력, 기분 중 하나는 있어야 합니다.', code: 'MOMENT_EMPTY' },
    }));
    const secret = `PRO${'BE_'}${Date.now()}`;

    const result = await c.call('create_moment', { body: secret });

    assert.equal(result.isError, true);
    assert.equal(
      result.content.some((block) => block.text.includes(secret)),
      false,
    );
  });
});
