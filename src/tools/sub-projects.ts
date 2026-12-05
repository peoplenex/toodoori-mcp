import { z } from 'zod';
import { defineTool } from './define.js';
import type { ToolContext } from './context.js';
import { clean, run } from '../result.js';
import { markdownEnvelope, shapeContent } from '../content.js';
import { contentModeParam, projectId, subProjectIdStr } from '../schema.js';
import { apiPath } from '../path.js';

/** 하위 프로젝트 도구 */
export function registerSubProjectTools(ctx: ToolContext): void {
  const { api } = ctx;
  defineTool(
    ctx,
    'list_sub_projects',
    {
      description: '프로젝트의 하위 프로젝트 목록. 응답 id가 인코딩 subProjectId.',
      inputSchema: { projectId, includeArchived: z.boolean().optional() },
    },
    async ({ projectId, includeArchived }) =>
      run(() => api.get(apiPath`/projects/${projectId}/sub-projects`, clean({ includeArchived }))),
  );

  defineTool(
    ctx,
    'get_sub_project',
    {
      description: '하위 프로젝트 상세(진행률·content 포함). content는 markdown으로 평탄화.',
      inputSchema: { subProjectId: subProjectIdStr, contentMode: contentModeParam },
    },
    async ({ subProjectId, contentMode }) =>
      run(async () => shapeContent(await api.get(apiPath`/sub-projects/${subProjectId}`), contentMode ?? 'full')),
  );

  defineTool(
    ctx,
    'update_sub_project',
    {
      description: '하위 프로젝트 부분 수정. content는 markdown. status=active|paused|completed.',
      inputSchema: {
        subProjectId: subProjectIdStr,
        name: z.string().min(1).optional(),
        emoji: z.string().optional(),
        color: z.string().optional().describe('#RRGGBB'),
        description: z.string().nullable().optional(),
        status: z.enum(['active', 'paused', 'completed']).optional(),
        content: z.string().nullable().optional().describe('markdown, null=비움'),
        sortOrder: z.number().int().optional(),
      },
    },
    async ({ subProjectId, content, ...rest }) =>
      run(() =>
        api.patch(
          apiPath`/sub-projects/${subProjectId}`,
          clean({
            ...rest,
            content: content === undefined ? undefined : content === null ? null : markdownEnvelope(content),
          }),
        ),
      ),
  );
}
