import { z } from 'zod';
import { defineTool } from './define.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToodooriApiError, type ToodooriClient } from '../client.js';
import { clean, run } from '../result.js';
import { projectId } from '../schema.js';

/**
 * 통계 도구.
 *
 * 엔드포인트가 7개지만 도구를 7개로 늘리면 스키마만 그만큼 문맥에 실린다.
 * 파라미터가 거의 겹치므로 kind 하나로 고르게 했다.
 *
 * daily-history 계열은 모든 계정이 쓸 수 있고, 나머지는 statistics 자격이 필요하다
 * (없으면 403 UPGRADE_REQUIRED).
 */
const KINDS = [
  'daily-history',
  'daily-history-tasks',
  'stage-duration',
  'productivity-rhythm',
  'label-distribution',
  'monthly-growth',
  'let-go',
] as const;

export function registerStatisticsTools(server: McpServer, api: ToodooriClient): void {
  defineTool(
    server,
    'get_project_statistics',
    {
      description:
        '프로젝트 통계. kind로 고른다, daily-history(날짜별 완료 이력, from·to 필수), daily-history-tasks(특정 날짜 완료 작업, date 필수), stage-duration(스테이지 체류), productivity-rhythm(요일·시간대 리듬), label-distribution(라벨 분포), monthly-growth(월별 성장, months), let-go(무늬 내려놓은 자리, from·to 필수). daily-history 외에는 statistics 자격 필요.',
      inputSchema: {
        projectId,
        kind: z.enum(KINDS),
        from: z.string().optional().describe('시작일 YYYY-MM-DD'),
        to: z.string().optional().describe('종료일 YYYY-MM-DD'),
        date: z.string().optional().describe('daily-history-tasks 전용, YYYY-MM-DD'),
        months: z.number().int().min(1).max(12).optional().describe('monthly-growth 전용(기본 3)'),
        // 생략하는 것이 기본이다. 값을 채워 보내면 서버가 프로필의 타임존을 볼 기회를
        // 잃는다. 예전 설명("기본 'Asia/Seoul'")은 읽는 쪽이 서울을 명시하도록 유도했다.
        timezone: z
          .string()
          .optional()
          .describe(
            'IANA 타임존 이름. 생략하면 서버가 사용자 프로필의 타임존을 쓰고, 그것도 없으면 UTC. ' +
              '사용자가 다른 지역 기준을 명시적으로 요구할 때만 지정한다',
          ),
        stageIds: z.array(z.number().int()).optional().describe('Finished 그룹 내 스테이지로 좁히기'),
        cursor: z.string().optional().describe('daily-history 페이지네이션'),
        limit: z.number().int().min(1).max(30).optional().describe('daily-history 활동일 수(기본 7)'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, kind, from, to, date, months, timezone, stageIds, cursor, limit }) =>
      run(() => {
        const base = `/projects/${projectId}/statistics`;
        const query = clean({
          from,
          to,
          timezone,
          months,
          cursor,
          limit,
          stageIds: stageIds?.length ? stageIds.join(',') : undefined,
        });

        if (kind === 'daily-history-tasks') {
          if (!date) throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'daily-history-tasks는 date가 필요합니다.');
          return api.get(`${base}/daily-history/${date}/tasks`, query);
        }
        if ((kind === 'daily-history' || kind === 'let-go') && (!from || !to)) {
          throw new ToodooriApiError(400, 'VALIDATION_ERROR', `${kind}는 from·to가 필요합니다.`);
        }
        return api.get(`${base}/${kind}`, query);
      }),
  );
}
