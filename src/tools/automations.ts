import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { projectId } from '../schema.js';

const ruleId = z.string().describe('규칙 id. list_automations 응답의 id를 그대로 쓴다.');

/**
 * ruleDefinition은 통과시킨다.
 *
 * trigger(event|schedule) + conditions + actions로 이뤄진 중첩 구조라, zod로 다 적으면
 * 스키마만 수 KB가 된다. 서버가 이미 검증(validateRuleDefinition)하므로 형태만 설명하고
 * 값은 그대로 넘긴다. 잘못된 정의는 서버가 400으로 되돌려주고 LLM이 code를 보고 고친다.
 */
const ruleDefinition = z
  .record(z.string(), z.unknown())
  .describe(
    '규칙 정의. { trigger: { type: "event"|"schedule", ... }, conditions?: {...}, actions: [...] } 형태. 서버가 검증하며 잘못되면 400.',
  );

/**
 * 자동화 규칙 도구 (automation 자격 필요).
 *
 * 주의: 규칙은 사람이 보지 않는 사이에 여러 작업을 한 번에 바꾼다. 실제로 필터가 빈
 * 스케줄 규칙이 전체 작업의 마감일을 밀어버린 사고가 있었다. 생성·수정은 사용자가
 * 무엇이 바뀌는지 확인한 뒤에 부르는 것이 맞다.
 */
export function registerAutomationTools(server: McpServer, api: ToodooriClient): void {
  defineTool(
    server,
    'list_automations',
    {
      description: '프로젝트의 자동화 규칙 목록. 실행 실패로 꺼진 규칙도 여기 보인다(enabled=false).',
      inputSchema: { projectId },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId }) => run(() => api.get(`/projects/${projectId}/automations`)),
  );

  defineTool(
    server,
    'get_automation',
    {
      description: '자동화 규칙 상세. 꺼진 규칙이면 recentFailedLogs에 최근 실패 사유가 담겨 온다.',
      inputSchema: { projectId, ruleId },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, ruleId }) => run(() => api.get(`/projects/${projectId}/automations/${ruleId}`)),
  );

  defineTool(
    server,
    'create_automation',
    {
      description:
        '자동화 규칙 생성. 규칙은 사람이 보지 않는 사이에 여러 작업을 바꾸므로, 무엇이 언제 바뀌는지 사용자에게 확인한 뒤 호출한다.',
      inputSchema: {
        projectId,
        name: z.string().min(1),
        ruleDefinition,
        description: z.string().optional(),
        enabled: z.boolean().optional().describe('기본 true'),
        priority: z.number().int().optional().describe('클수록 먼저 실행(기본 0)'),
      },
    },
    async ({ projectId, ...body }) => run(() => api.post(`/projects/${projectId}/automations`, clean(body))),
  );

  defineTool(
    server,
    'update_automation',
    {
      description: '자동화 규칙 부분 수정. ruleDefinition을 주면 전체 교체된다.',
      inputSchema: {
        projectId,
        ruleId,
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        enabled: z.boolean().optional(),
        priority: z.number().int().optional(),
        ruleDefinition: ruleDefinition.optional(),
      },
    },
    async ({ projectId, ruleId, ...body }) =>
      run(() => api.patch(`/projects/${projectId}/automations/${ruleId}`, clean(body))),
  );

  defineTool(
    server,
    'toggle_automation',
    {
      description: '자동화 규칙 활성/비활성 뒤집기. 실패로 꺼진 규칙을 원인 해결 후 되살릴 때 쓴다.',
      inputSchema: { projectId, ruleId },
    },
    async ({ projectId, ruleId }) => run(() => api.post(`/projects/${projectId}/automations/${ruleId}/toggle`)),
  );

  defineTool(
    server,
    'delete_automation',
    {
      description: '자동화 규칙 삭제.',
      inputSchema: { projectId, ruleId },
      annotations: { destructiveHint: true },
    },
    async ({ projectId, ruleId }) => run(() => api.delete(`/projects/${projectId}/automations/${ruleId}`)),
  );

  defineTool(
    server,
    'trigger_automation',
    {
      description:
        '규칙 하나를 지금 실행한다. 대상 작업이 실제로 바뀌므로 사용자 확인 후 호출. 결과에 몇 건이 바뀌었는지 담긴다.',
      inputSchema: { projectId, ruleId },
      annotations: { destructiveHint: true },
    },
    async ({ projectId, ruleId }) => run(() => api.post(`/projects/${projectId}/automations/${ruleId}/trigger`)),
  );

  defineTool(
    server,
    'trigger_schedule_automations',
    {
      description:
        '프로젝트의 스케줄 규칙을 모두 지금 실행한다. 범위가 넓어 되돌리기 어렵다, 사용자가 명시적으로 요청했을 때만.',
      inputSchema: { projectId },
      annotations: { destructiveHint: true },
    },
    async ({ projectId }) => run(() => api.post(`/projects/${projectId}/automations/trigger-schedules`)),
  );
}
