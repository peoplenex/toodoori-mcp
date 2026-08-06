import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { markdownEnvelope, shapeContent } from '../content.js';
import { contentModeParam, DEFAULT_SEARCH_LIMIT, projectId, searchCommon, stageId, taskNumber } from '../schema.js';
import { SubProjectIndex } from '../lookup.js';

/** 작업 검색/조회/변경 도구 */
export function registerTaskTools(server: McpServer, api: ToodooriClient): void {
  const subProjects = new SubProjectIndex(api);

  // ════════════ 읽기 ════════════
  defineTool(
    server,
    'search_all_tasks',
    {
      description:
        '내 모든 프로젝트를 가로지르는 작업 검색(가장 잦은 조회). 마감 임박/없음(dateMatch=null/rangeOrNull)·키워드·라벨·우선순위. projectIds(인코딩)로 좁히기 가능.',
      inputSchema: {
        ...searchCommon,
        projectIds: z.array(z.string()).optional().describe('좁힐 프로젝트(인코딩 projectId) 목록'),
        contentMode: contentModeParam,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ contentMode, limit, ...args }) =>
      run(async () =>
        shapeContent(
          await api.post('/tasks/search', clean({ ...args, limit: limit ?? DEFAULT_SEARCH_LIMIT })),
          contentMode ?? 'preview',
        ),
      ),
  );

  defineTool(
    server,
    'search_tasks',
    {
      description:
        '한 프로젝트 내 작업 검색/필터. 스테이지(stageId/stageIds)·워크플로 그룹(workflowGroupId|Name)·하위프로젝트(subProjectId, "none"=미분류)·날짜 필터. 응답에 wgId/stageName 포함.',
      inputSchema: {
        projectId,
        ...searchCommon,
        taskNumber: z.number().int().optional().describe('정확 매칭'),
        stageId: z.number().int().optional(),
        stageIds: z.array(z.number().int()).optional().describe('여러 스테이지(OR)'),
        workflowGroupId: z.number().int().optional(),
        workflowGroupName: z.enum(['Backlog', 'Planning', 'Progressing', 'Finished']).optional(),
        subProjectId: z.string().optional().describe('인코딩 subProjectId, 또는 "none"=미분류'),
        parentTaskId: z.number().int().optional(),
        contentMode: contentModeParam,
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, contentMode, limit, ...rest }) =>
      run(async () => {
        await subProjects.assertBelongs(projectId, rest.subProjectId);
        return shapeContent(
          await api.post(
            `/projects/${projectId}/tasks/search`,
            clean({ ...rest, limit: limit ?? DEFAULT_SEARCH_LIMIT }),
          ),
          contentMode ?? 'preview',
        );
      }),
  );

  defineTool(
    server,
    'get_task',
    {
      description: '작업 상세(내용·체크리스트·노트·라벨 등 임베드). 본문과 노트는 markdown으로 평탄화해 반환.',
      inputSchema: { projectId, taskNumber, contentMode: contentModeParam },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, taskNumber, contentMode }) =>
      run(async () =>
        shapeContent(await api.get(`/projects/${projectId}/tasks/${taskNumber}/full`), contentMode ?? 'full'),
      ),
  );

  // ════════════ 쓰기 ════════════
  defineTool(
    server,
    'create_task',
    {
      description: '작업 생성. stageId(raw, 필수)·title 필수. content는 markdown 문자열(서버에서 봉투로 저장).',
      inputSchema: {
        projectId,
        stageId: stageId.describe('대상 스테이지 raw id(필수)'),
        title: z.string().min(1),
        content: z.string().optional().describe('본문(markdown)'),
        priority: z.number().int().min(1).max(5).optional().describe('1~5 (기본 3)'),
        labels: z.array(z.number().int()).optional().describe('raw labelId 목록'),
        subProjectId: z.string().nullable().optional().describe('인코딩 subProjectId 또는 null'),
        parentTaskId: z.number().int().optional().describe('상위 작업의 전역 tasks.id(드묾)'),
        expectedStartAt: z.string().optional().describe('시작 예정(ISO 8601)'),
        expectedEndAt: z.string().optional().describe('마감 예정(ISO 8601)'),
      },
    },
    async ({ projectId, content, ...rest }) =>
      run(async () => {
        await subProjects.assertBelongs(projectId, rest.subProjectId);
        return api.post(
          `/projects/${projectId}/tasks`,
          clean({ ...rest, content: content ? markdownEnvelope(content) : undefined }),
        );
      }),
  );

  defineTool(
    server,
    'update_task',
    {
      description:
        '작업 부분 수정(생략=유지, null=비움). content는 markdown, labels는 전체 교체. 회고는 작업 단위로는 더 이상 저장되지 않는다(계정 단위 회고 API 사용).',
      inputSchema: {
        projectId,
        taskNumber,
        title: z.string().min(1).optional(),
        content: z.string().nullable().optional().describe('본문(markdown), null=비움'),
        priority: z.number().int().min(1).max(5).optional(),
        stageId: z.number().int().optional(),
        subProjectId: z.string().nullable().optional(),
        labels: z.array(z.number().int()).optional().describe('전체 교체'),
        expectedStartAt: z.string().nullable().optional(),
        expectedEndAt: z.string().nullable().optional(),
        actualStartAt: z.string().nullable().optional(),
        actualEndAt: z.string().nullable().optional(),
      },
    },
    async ({ projectId, taskNumber, content, ...rest }) =>
      run(async () => {
        await subProjects.assertBelongs(projectId, rest.subProjectId);
        return api.put(
          `/projects/${projectId}/tasks/${taskNumber}`,
          clean({
            ...rest,
            content: content === undefined ? undefined : content === null ? null : markdownEnvelope(content),
          }),
        );
      }),
  );

  defineTool(
    server,
    'move_task',
    {
      description:
        '작업을 다른 스테이지로 이동. 소프트 WIP 초과는 진행+경고, 하드 초과는 400 WIP.LIMIT_EXCEEDED로 차단.',
      inputSchema: { projectId, taskNumber, stageId: stageId.describe('목적지 스테이지 raw id') },
    },
    async ({ projectId, taskNumber, stageId }) =>
      run(() => api.put(`/projects/${projectId}/tasks/${taskNumber}/move`, { stageId })),
  );

  defineTool(
    server,
    'move_tasks',
    {
      description: '여러 작업을 한 스테이지로 일괄 이동(최대 100).',
      inputSchema: {
        projectId,
        taskNumbers: z.array(z.number().int()).max(100).describe('이동할 작업 번호들(최대 100)'),
        targetStageId: stageId.describe('목적지 스테이지 raw id'),
      },
    },
    async ({ projectId, taskNumbers, targetStageId }) =>
      run(() => api.post(`/projects/${projectId}/tasks/bulk-move`, { taskNumbers, targetStageId })),
  );

  defineTool(
    server,
    'archive_task',
    {
      description: '작업 보관(가역, unarchive_task로 복원).',
      inputSchema: { projectId, taskNumber },
    },
    async ({ projectId, taskNumber }) =>
      run(() => api.post(`/projects/${projectId}/tasks/${taskNumber}/archive`, undefined)),
  );

  defineTool(
    server,
    'archive_tasks',
    {
      description: '여러 작업 일괄 보관(최대 100). 이미 보관/삭제분은 무시.',
      inputSchema: { projectId, taskNumbers: z.array(z.number().int()).max(100) },
    },
    async ({ projectId, taskNumbers }) =>
      run(() => api.post(`/projects/${projectId}/tasks/bulk-archive`, { taskNumbers })),
  );

  defineTool(
    server,
    'unarchive_task',
    {
      description: '보관된 작업을 원래 스테이지로 복원.',
      inputSchema: { projectId, taskNumber },
    },
    async ({ projectId, taskNumber }) =>
      run(() => api.post(`/projects/${projectId}/tasks/${taskNumber}/unarchive`, undefined)),
  );

  defineTool(
    server,
    'unarchive_tasks',
    {
      description: '보관된 작업 일괄 복원(최대 100). 보관 상태가 아닌 번호는 무시.',
      inputSchema: { projectId, taskNumbers: z.array(z.number().int()).max(100) },
    },
    async ({ projectId, taskNumbers }) =>
      run(() => api.post(`/projects/${projectId}/tasks/bulk-unarchive`, { taskNumbers })),
  );

  defineTool(
    server,
    'restore_tasks',
    {
      description: '소프트 삭제된 작업을 되살린다(보관 해제가 아니라 삭제 취소). delete_task를 되돌릴 때 사용.',
      inputSchema: {
        projectId,
        taskNumbers: z.array(z.number().int()).min(1).max(100).describe('복원할 작업 번호들'),
      },
    },
    async ({ projectId, taskNumbers }) => run(() => api.post(`/projects/${projectId}/tasks/restore`, { taskNumbers })),
  );

  defineTool(
    server,
    'get_archive_stats',
    {
      description: '보관함 통계(보관 작업 수 등).',
      inputSchema: { projectId },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) => run(() => api.get(`/projects/${projectId}/tasks/archive-stats`)),
  );

  defineTool(
    server,
    'delete_task',
    {
      description: '작업 소프트 삭제(restore 가능). 사용자 확인 후 호출 권장.',
      inputSchema: { projectId, taskNumber },
      annotations: { destructiveHint: true },
    },
    async ({ projectId, taskNumber }) => run(() => api.delete(`/projects/${projectId}/tasks/${taskNumber}`)),
  );

  defineTool(
    server,
    'create_checklist_item',
    {
      description: '작업에 체크리스트 항목 추가.',
      inputSchema: {
        projectId,
        taskNumber,
        title: z.string().min(1).max(255),
        dueDate: z.string().optional().describe('마감(ISO 8601, 선택)'),
      },
    },
    async ({ projectId, taskNumber, title, dueDate }) =>
      run(() => api.post(`/projects/${projectId}/tasks/${taskNumber}/checklists`, clean({ title, dueDate }))),
  );

  defineTool(
    server,
    'update_checklist_item',
    {
      description: '체크리스트 항목 수정(완료 토글·제목·마감).',
      inputSchema: {
        projectId,
        taskNumber,
        itemId: z.number().int().describe('raw 체크리스트 항목 id(get_task 응답에 임베드)'),
        title: z.string().min(1).max(255).optional(),
        isCompleted: z.boolean().optional(),
        dueDate: z.string().nullable().optional().describe('null=비움'),
      },
    },
    async ({ projectId, taskNumber, itemId, ...rest }) =>
      run(() => api.put(`/projects/${projectId}/tasks/${taskNumber}/checklists/${itemId}`, clean(rest))),
  );

  defineTool(
    server,
    'create_task_note',
    {
      description: '작업에 노트 추가. content는 markdown.',
      inputSchema: { projectId, taskNumber, content: z.string().min(1).describe('노트 본문(markdown)') },
    },
    async ({ projectId, taskNumber, content }) =>
      run(() => api.post(`/projects/${projectId}/tasks/${taskNumber}/notes`, { content: markdownEnvelope(content) })),
  );
}
