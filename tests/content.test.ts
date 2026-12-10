import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { envelopeToMarkdown, markdownEnvelope, momentReferenceLine, shapeContent, truncate } from '../src/content.js';

/** 서버가 실제로 돌려주는 모양의 TipTap 봉투를 만든다. */
function tiptap(content: unknown[]): Record<string, unknown> {
  return {
    version: '1.0',
    editor: 'tiptap',
    format: 'json',
    data: { type: 'doc', content },
    updatedAt: '2026-08-05T22:01:36.267Z',
  };
}

const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
const paragraph = (value: string) => ({ type: 'paragraph', content: [text(value)] });

describe('envelopeToMarkdown', () => {
  it('문단과 제목을 markdown으로 바꾼다', () => {
    const md = envelopeToMarkdown(
      tiptap([{ type: 'heading', attrs: { level: 2 }, content: [text('오늘 할 일')] }, paragraph('본문 한 줄')]),
    );
    assert.equal(md, '## 오늘 할 일\n\n본문 한 줄');
  });

  it('중첩 목록의 계층을 들여쓰기로 남긴다', () => {
    const md = envelopeToMarkdown(
      tiptap([
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                paragraph('상위'),
                { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('하위')] }] },
              ],
            },
          ],
        },
      ]),
    );
    assert.equal(md, '- 상위\n  - 하위');
  });

  it('번호 목록은 start부터 번호를 매긴다', () => {
    const md = envelopeToMarkdown(
      tiptap([
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [
            { type: 'listItem', content: [paragraph('세 번째')] },
            { type: 'listItem', content: [paragraph('네 번째')] },
          ],
        },
      ]),
    );
    assert.equal(md, '3. 세 번째\n4. 네 번째');
  });

  it('굵게·기울임·코드·링크 마크를 기호로 살린다', () => {
    const md = envelopeToMarkdown(
      tiptap([
        {
          type: 'paragraph',
          content: [
            text('굵게', [{ type: 'bold' }]),
            text('기울임', [{ type: 'italic' }]),
            text('코드', [{ type: 'code' }]),
            text('링크', [{ type: 'link', attrs: { href: 'https://toodoori.com' } }]),
          ],
        },
      ]),
    );
    assert.equal(md, '**굵게***기울임*`코드`[링크](https://toodoori.com)');
  });

  it('체크리스트의 완료 상태를 남긴다', () => {
    const md = envelopeToMarkdown(
      tiptap([
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [paragraph('끝난 것')] },
            { type: 'taskItem', attrs: { checked: false }, content: [paragraph('남은 것')] },
          ],
        },
      ]),
    );
    assert.equal(md, '- [x] 끝난 것\n- [ ] 남은 것');
  });

  it('코드 블록은 언어를 붙여 감싼다', () => {
    const md = envelopeToMarkdown(
      tiptap([{ type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const a = 1;')] }]),
    );
    assert.equal(md, '```ts\nconst a = 1;\n```');
  });

  it('모르는 노드도 안쪽 텍스트는 잃지 않는다', () => {
    const md = envelopeToMarkdown(tiptap([{ type: 'callout', content: [paragraph('알 수 없는 블록의 본문')] }]));
    assert.equal(md, '알 수 없는 블록의 본문');
  });

  it('markdown 봉투는 그대로 돌려준다', () => {
    assert.equal(envelopeToMarkdown(markdownEnvelope('# 제목')), '# 제목');
  });

  it('html 봉투는 태그를 걷어낸다', () => {
    const md = envelopeToMarkdown({ version: '1.0', editor: 'html', format: 'html', data: '<p>한 줄</p><p>두 줄</p>' });
    assert.equal(md, '한 줄\n두 줄');
  });

  it('봉투가 아니면 null', () => {
    assert.equal(envelopeToMarkdown({ hello: 'world' }), null);
    assert.equal(envelopeToMarkdown(null), null);
  });
});

describe('shapeContent', () => {
  const payload = {
    tasks: [
      { id: 1, title: '첫째', content: tiptap([paragraph('가'.repeat(300))]) },
      { id: 2, title: '둘째', content: null },
    ],
    pagination: { page: 1 },
  };

  it('preview는 앞부분만 남기고 안내를 붙인다', () => {
    const shaped = shapeContent(payload, 'preview', 50) as typeof payload;
    const body = shaped.tasks[0].content as unknown as string;
    assert.ok(body.startsWith('가'.repeat(50)));
    assert.ok(body.includes('생략'));
    assert.equal(shaped.tasks[1].content, null);
  });

  it('full은 전문을 markdown으로 남긴다', () => {
    const shaped = shapeContent(payload, 'full') as typeof payload;
    assert.equal((shaped.tasks[0].content as unknown as string).length, 300);
  });

  it('none은 본문 키를 지운다', () => {
    const shaped = shapeContent(payload, 'none') as { tasks: Record<string, unknown>[] };
    assert.equal('content' in shaped.tasks[0], false);
    // 봉투가 아닌 값(null)은 그대로 둔다
    assert.equal(shaped.tasks[1].content, null);
  });

  it('본문 밖의 구조는 건드리지 않는다', () => {
    const shaped = shapeContent(payload, 'preview') as typeof payload;
    assert.deepEqual(shaped.pagination, { page: 1 });
    assert.equal(shaped.tasks[0].title, '첫째');
  });
});

describe('truncate', () => {
  it('한도 안이면 그대로 둔다', () => {
    assert.equal(truncate('짧다', 10), '짧다');
  });
  it('넘으면 자르고 남은 길이를 알려준다', () => {
    const out = truncate('가'.repeat(20), 5);
    assert.ok(out.startsWith('가'.repeat(5)));
    assert.ok(out.includes('15자'));
  });
});

describe("글 본문의 '지금' 참조 (momentReference)", () => {
  const momentRef = (recordedAt: unknown = '2026-12-09T14:20:00+09:00') => ({
    type: 'momentReference',
    attrs: { momentId: 4242, recordedAt },
  });

  it('앞뒤 문단과 나뉜 한 줄로 적고 momentId는 싣지 않는다', () => {
    const md = envelopeToMarkdown(tiptap([paragraph('앞 문단'), momentRef(), paragraph('뒤 문단')]));
    assert.equal(md, "앞 문단\n\n'지금' 기록: 2026-12-09 14:20\n\n뒤 문단");
    assert.ok(!md?.includes('4242'));
  });

  it('Z로 끝나면 UTC 벽시계를 그대로 쓴다', () => {
    assert.equal(momentReferenceLine({ recordedAt: '2026-12-09T05:20:00.000Z' }), "'지금' 기록: 2026-12-09 05:20");
  });

  for (const [label, recordedAt] of [
    ['오프셋이 없으면', '2026-12-09T14:20:00'],
    ['시각이 범위 밖이면', '2026-12-09T24:00:00Z'],
    ['문자열이 아니면', 1765257600000],
  ] as const) {
    it(`recordedAt이 ${label} 쌍점 없이 이름만 적는다`, () => {
      assert.equal(momentReferenceLine({ recordedAt }), "'지금' 기록");
    });
  }

  it('참조만 있고 평문이 없는 본문도 한 줄이 남는다', () => {
    assert.equal(envelopeToMarkdown(tiptap([momentRef()])), "'지금' 기록: 2026-12-09 14:20");
  });

  it('모르는 에디터 본문을 긁을 때도 attrs 값은 싣지 않는다', () => {
    const md = envelopeToMarkdown({
      version: '1.0',
      editor: 'unknown',
      format: 'custom',
      data: { blocks: [{ text: '남긴 글' }, momentRef(), { attrs: { src: 'https://example.com/a.png' } }] },
    });
    assert.equal(md, "남긴 글\n'지금' 기록: 2026-12-09 14:20");
  });

  it('목록 미리보기(preview)에도 momentId와 원래 시각 문자열이 나가지 않는다', () => {
    const shaped = shapeContent({ items: [{ id: 1, content: tiptap([momentRef()]) }] }, 'preview');
    const out = JSON.stringify(shaped);
    assert.ok(!out.includes('4242'));
    assert.ok(!out.includes('2026-12-09T14:20:00+09:00'));
    assert.ok(out.includes("'지금' 기록: 2026-12-09 14:20"));
  });
});
