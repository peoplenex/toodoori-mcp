import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { truncate } from '../content.js';
import { projectId } from '../schema.js';
import { isTextEntry, readZipEntries } from '../zip.js';

const templateId = z.number().int().min(1).describe('템플릿 id. list_export_templates 응답의 id.');

/** 내보내기 결과에서 텍스트로 돌려줄 최대 길이 */
const MAX_EXPORT_CHARS = 100000;

/**
 * 내보내기 도구 (export 자격 필요).
 *
 * markdown 내보내기는 첨부 포함 여부와 무관하게 항상 ZIP으로 온다. 의존성 없이 풀어
 * 텍스트 파일만 돌려주고, 이진 첨부는 이름만 남긴다.
 */
export function registerExportTools(server: McpServer, api: ToodooriClient): void {
  defineTool(
    server,
    'export_tasks',
    {
      description:
        '작업을 markdown/csv/json으로 내보낸다(최대 100건). 서버가 ZIP으로 주면 풀어서 텍스트 파일 내용을 돌려준다(이진 첨부는 이름만).',
      inputSchema: {
        projectId,
        taskNumbers: z.array(z.number().int()).min(1).max(100),
        outputType: z.enum(['markdown', 'csv', 'json']).optional().describe('기본 markdown'),
        format: z.enum(['individual', 'merged']).optional().describe('기본 merged(한 파일로 합침)'),
        templateId: templateId.optional().describe('markdown 전용. 미지정 시 기본 템플릿'),
        includeAttachments: z.boolean().optional().describe('기본 false(true면 ZIP)'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, taskNumbers, outputType, format, templateId, includeAttachments }) =>
      run(async () => {
        const { contentType, bytes } = await api.downloadRaw(`/projects/${projectId}/tasks/export`, {
          method: 'POST',
          body: clean({
            taskNumbers,
            format: format ?? 'merged',
            outputType: outputType ?? 'markdown',
            includeAttachments: includeAttachments ?? false,
            templateId,
          }),
        });

        // markdown 내보내기는 항상 ZIP이라 여기서 풀어 텍스트만 돌려준다.
        if (/zip|octet-stream/i.test(contentType ?? '')) {
          const entries = readZipEntries(bytes);
          const texts = entries.filter((e) => isTextEntry(e.name));
          const others = entries.filter((e) => !isTextEntry(e.name)).map((e) => e.name);
          const body = texts.map((e) => `<!-- ${e.name} -->\n${Buffer.from(e.bytes).toString('utf8')}`).join('\n\n');
          return {
            files: texts.map((e) => e.name),
            skippedBinaries: others,
            text: truncate(body, MAX_EXPORT_CHARS),
          };
        }
        return truncate(Buffer.from(bytes).toString('utf8'), MAX_EXPORT_CHARS);
      }),
  );

  defineTool(
    server,
    'list_export_templates',
    {
      description:
        '내보내기 템플릿 목록. 응답에 지원 변수 목록(knownVariables)과 내장 기본 템플릿(builtinTemplate)이 함께 온다, 새 템플릿을 만들 때 이걸 베껴 시작한다.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(() => api.get('/export-templates')),
  );

  defineTool(
    server,
    'create_export_template',
    {
      description:
        '내보내기 템플릿 생성. content는 {{변수}}를 쓰는 markdown 본문. 지원하지 않는 변수는 저장은 되고 unknownVariables로 알려준다.',
      inputSchema: {
        name: z.string().min(1).max(100).describe('사용자 내에서 유일'),
        content: z.string().min(1).max(32768),
        isDefault: z.boolean().optional().describe('기본으로 지정(기존 기본은 해제)'),
      },
    },
    async (body) => run(() => api.post('/export-templates', clean(body))),
  );

  defineTool(
    server,
    'update_export_template',
    {
      description: '내보내기 템플릿 수정(기본 지정 포함).',
      inputSchema: {
        templateId,
        name: z.string().min(1).max(100).optional(),
        content: z.string().min(1).max(32768).optional(),
        isDefault: z.boolean().optional(),
      },
    },
    async ({ templateId, ...body }) => run(() => api.put(`/export-templates/${templateId}`, clean(body))),
  );

  defineTool(
    server,
    'delete_export_template',
    {
      description: '내보내기 템플릿 삭제.',
      inputSchema: { templateId },
      annotations: { destructiveHint: true },
    },
    async ({ templateId }) => run(() => api.delete(`/export-templates/${templateId}`)),
  );

  defineTool(
    server,
    'preview_export_template',
    {
      description: '템플릿을 샘플 데이터로 렌더해 결과를 미리 본다. 저장 전에 변수 이름이 맞는지 확인하는 용도.',
      inputSchema: { content: z.string().min(1).max(32768).describe('미리 볼 템플릿 본문') },
      annotations: { readOnlyHint: true },
    },
    async ({ content }) => run(() => api.post('/export-templates/preview', { content })),
  );
}
