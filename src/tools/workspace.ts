import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { markdownEnvelope, shapeContent } from '../content.js';
import { contentModeParam, projectId, subProjectIdStr, taskNumber } from '../schema.js';

const noteId = z.string().describe('인코딩된 노트 id. list_sub_project_notes 응답의 id.');

/**
 * 프로젝트 브리프, 하위 프로젝트 노트, 작업 관계 도구.
 *
 * 셋 다 "작업 하나" 바깥의 맥락을 담는 자리다. LLM이 프로젝트를 이해하거나
 * 작업 사이의 의존을 읽으려면 여기가 필요하다.
 */
export function registerWorkspaceTools(server: McpServer, api: ToodooriClient): void {
  // ── 프로젝트 브리프 (프로젝트당 1개, 자유 문서) ──
  defineTool(
    server,
    'get_project_brief',
    {
      description: '프로젝트 브리프(목표·배경을 적어두는 프로젝트당 1개 문서). 없으면 data가 null.',
      inputSchema: { projectId, contentMode: contentModeParam },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, contentMode }) =>
      run(async () => shapeContent(await api.get(`/projects/${projectId}/brief`), contentMode ?? 'full')),
  );

  defineTool(
    server,
    'update_project_brief',
    {
      description: '프로젝트 브리프 저장(전체 교체, 없으면 생성). content는 markdown.',
      inputSchema: { projectId, content: z.string().min(1).describe('브리프 본문(markdown)') },
    },
    async ({ projectId, content }) =>
      run(async () =>
        shapeContent(await api.put(`/projects/${projectId}/brief`, { content: markdownEnvelope(content) }), 'full'),
      ),
  );

  // ── 하위 프로젝트 노트 ──
  defineTool(
    server,
    'list_sub_project_notes',
    {
      description: '하위 프로젝트의 노트 목록(최신순). 보관된 하위 프로젝트에서도 조회·작성 가능.',
      inputSchema: { subProjectId: subProjectIdStr, contentMode: contentModeParam },
      annotations: { readOnlyHint: true },
    },
    async ({ subProjectId, contentMode }) =>
      run(async () => shapeContent(await api.get(`/sub-projects/${subProjectId}/notes`), contentMode ?? 'full')),
  );

  defineTool(
    server,
    'create_sub_project_note',
    {
      description: '하위 프로젝트에 노트 추가. content는 markdown.',
      inputSchema: { subProjectId: subProjectIdStr, content: z.string().min(1).describe('노트 본문(markdown)') },
    },
    async ({ subProjectId, content }) =>
      run(async () =>
        shapeContent(
          await api.post(`/sub-projects/${subProjectId}/notes`, { content: markdownEnvelope(content) }),
          'full',
        ),
      ),
  );

  defineTool(
    server,
    'update_sub_project_note',
    {
      description: '하위 프로젝트 노트 수정(본문 전체 교체).',
      inputSchema: { subProjectId: subProjectIdStr, noteId, content: z.string().min(1).describe('새 본문(markdown)') },
    },
    async ({ subProjectId, noteId, content }) =>
      run(async () =>
        shapeContent(
          await api.put(`/sub-projects/${subProjectId}/notes/${noteId}`, { content: markdownEnvelope(content) }),
          'full',
        ),
      ),
  );

  defineTool(
    server,
    'delete_sub_project_note',
    {
      description: '하위 프로젝트 노트 소프트 삭제.',
      inputSchema: { subProjectId: subProjectIdStr, noteId },
      annotations: { destructiveHint: true },
    },
    async ({ subProjectId, noteId }) => run(() => api.delete(`/sub-projects/${subProjectId}/notes/${noteId}`)),
  );

  // ── 작업 관계 ──
  defineTool(
    server,
    'list_task_relations',
    {
      description:
        '한 작업의 관계 목록. blocks(이 작업이 막고 있는 것)·dependsOn(이 작업을 막고 있는 것)·related로 나뉘어 온다.',
      inputSchema: { projectId, taskNumber },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, taskNumber }) => run(() => api.get(`/projects/${projectId}/tasks/${taskNumber}/relations`)),
  );

  defineTool(
    server,
    'create_task_relation',
    {
      description:
        '두 작업을 잇는다. blocks는 방향이 있어 이 작업이 대상을 막는다(중복은 409). related는 방향이 없고 이미 있으면 기존 관계를 그대로 돌려준다. 두 작업은 같은 프로젝트여야 한다.',
      inputSchema: {
        projectId,
        taskNumber,
        targetTaskNumber: z.number().int().min(1).describe('상대 작업 번호(같은 프로젝트)'),
        relationType: z.enum(['blocks', 'related']),
      },
    },
    async ({ projectId, taskNumber, targetTaskNumber, relationType }) =>
      run(() => api.post(`/projects/${projectId}/tasks/${taskNumber}/relations`, { targetTaskNumber, relationType })),
  );

  defineTool(
    server,
    'delete_task_relation',
    {
      description: '작업 관계 삭제. relationId는 list_task_relations 응답의 id.',
      inputSchema: { projectId, taskNumber, relationId: z.number().int().min(1) },
      annotations: { destructiveHint: true },
    },
    async ({ projectId, taskNumber, relationId }) =>
      run(() => api.delete(`/projects/${projectId}/tasks/${taskNumber}/relations/${relationId}`)),
  );

  // ── 외부 링크 (Jira 등) ──
  defineTool(
    server,
    'resolve_external_issue',
    {
      description:
        '외부 이슈 URL(Jira)을 제목·본문·상태로 정규화한다. 작업을 만들기 전에 이걸로 제목을 얻는 흐름. 연결이 없거나 URL이 이슈가 아니면 400.',
      inputSchema: { url: z.string().url().describe('예: https://acme.atlassian.net/browse/PROJ-123') },
      annotations: { readOnlyHint: true },
    },
    async ({ url }) => run(() => api.post('/integrations/resolve', { url })),
  );

  defineTool(
    server,
    'add_task_external_link',
    {
      description: '작업에 외부 이슈 링크를 붙인다. 같은 url이 이미 있으면 기존 링크를 그대로 돌려준다(멱등).',
      inputSchema: {
        projectId,
        taskNumber,
        url: z.string().url(),
        title: z.string().optional(),
        provider: z.enum(['jira']).optional().describe('기본 jira'),
      },
    },
    async ({ projectId, taskNumber, url, title, provider }) =>
      run(() =>
        api.post(
          `/projects/${projectId}/tasks/${taskNumber}/external-links`,
          clean({ provider: provider ?? 'jira', url, title }),
        ),
      ),
  );

  defineTool(
    server,
    'delete_task_external_link',
    {
      description: '작업의 외부 링크 삭제. linkId는 get_task 응답의 externalLinks[].id.',
      inputSchema: { projectId, taskNumber, linkId: z.number().int().min(1) },
      annotations: { destructiveHint: true },
    },
    async ({ projectId, taskNumber, linkId }) =>
      run(() => api.delete(`/projects/${projectId}/tasks/${taskNumber}/external-links/${linkId}`)),
  );
}
