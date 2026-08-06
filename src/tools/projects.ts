import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { run } from '../result.js';
import { shapeContent } from '../content.js';
import { contentModeParam, projectId } from '../schema.js';

/** 프로젝트/스테이지 조회 도구 */
export function registerProjectTools(server: McpServer, api: ToodooriClient): void {
  defineTool(
    server,
    'list_projects',
    {
      description:
        '내 프로젝트 목록. 프로젝트는 보통 하나뿐이고 다른 도구가 알아서 잡으므로, 이 도구를 먼저 부를 필요는 없다. 이름을 확인하거나 프로젝트가 여러 개일 때만 쓴다.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(() => api.get('/projects')),
  );

  defineTool(
    server,
    'get_project_board',
    {
      description:
        '프로젝트 보드 전체(workflowGroups→stages→tasks). raw stageId·taskNumber·wgId 확보용. 작업 본문은 기본 제외(구조 파악용).',
      inputSchema: { projectId, contentMode: contentModeParam },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, contentMode }) =>
      run(async () => shapeContent(await api.get(`/projects/${projectId}/details`), contentMode ?? 'none')),
  );

  defineTool(
    server,
    'get_project_stages',
    {
      description: '프로젝트의 스테이지(칸반 컬럼) 목록. create_task/move_task에 쓸 raw stageId 확보용.',
      inputSchema: { projectId },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) => run(() => api.get(`/projects/${projectId}/stages`)),
  );
}
