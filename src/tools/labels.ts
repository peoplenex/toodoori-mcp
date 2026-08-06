import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { projectId, taskNumber } from '../schema.js';

/** 라벨 도구 */
export function registerLabelTools(server: McpServer, api: ToodooriClient): void {
  defineTool(
    server,
    'list_labels',
    {
      description: '프로젝트 라벨 목록. 응답 id가 raw labelId(검색/라벨 도구 입력에 사용).',
      inputSchema: { projectId },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) => run(() => api.get('/labels', { projectId })),
  );

  defineTool(
    server,
    'create_label',
    {
      description: '프로젝트 라벨 생성. name은 프로젝트 내 유일(중복 409), color는 #RRGGBB.',
      inputSchema: {
        projectId,
        name: z.string().min(1),
        color: z.string().optional().describe('#RRGGBB'),
      },
    },
    async ({ projectId, name, color }) => run(() => api.post('/labels', clean({ projectId, name, color }))),
  );

  defineTool(
    server,
    'update_task_labels',
    {
      description: '작업 라벨 증분 수정(add/remove). 안전한 부분 변경.',
      inputSchema: {
        projectId,
        taskNumber,
        add: z.array(z.number().int()).optional().describe('추가할 raw labelId'),
        remove: z.array(z.number().int()).optional().describe('제거할 raw labelId'),
      },
    },
    async ({ projectId, taskNumber, add, remove }) =>
      run(() => api.patch(`/projects/${projectId}/tasks/${taskNumber}/labels`, clean({ add, remove }))),
  );
}
