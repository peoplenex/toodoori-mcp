import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * 자주 쓰는 흐름을 프롬프트로 묶는다.
 *
 * 도구는 낱개의 동작만 알려준다. "오늘 뭐부터 하지"는 도구 하나가 아니라
 * 검색 -> 정렬 -> 판단의 조합인데, 매번 LLM이 조합을 새로 짜면 결과가 들쭉날쭉하다.
 * 클라이언트에서 슬래시 명령처럼 고를 수 있는 자리에 흐름을 적어 둔다.
 */
export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'today_briefing',
    {
      title: '오늘 브리핑',
      description: '마감이 임박했거나 지난 작업, 진행 중인 작업을 모아 오늘 무엇부터 할지 정리한다.',
      argsSchema: {
        projectId: z.string().optional().describe('특정 프로젝트만 볼 때(인코딩 projectId)'),
      },
    },
    ({ projectId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              '오늘 무엇부터 할지 정리해줘.',
              '',
              '1. search_all_tasks로 마감이 지났거나 이번 주 안에 오는 작업을 찾는다',
              '   (dateField=expectedEnd, dateMatch=range, sortBy=expectedEnd, sortOrder=asc).',
              '2. 진행 중인 작업도 따로 본다(workflowGroupName=Progressing).',
              '3. 우선순위와 마감을 함께 보고 3~5개로 추린 다음, 왜 그 순서인지 한 줄씩 붙인다.',
              '4. 이미 지난 마감은 따로 모아 다시 잡을지 물어본다.',
              '',
              projectId ? `대상 프로젝트: ${projectId}` : '모든 프로젝트를 대상으로 한다.',
              '',
              '본문 전체는 필요 없다. 목록은 기본값(contentMode=preview)으로 충분하다.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'write_retrospective',
    {
      title: '회고 쓰기',
      description: '기간 안에 끝낸 작업을 모아 회고 초안을 만들고, 확인을 받아 저장한다.',
      argsSchema: {
        period: z.string().optional().describe('예: 오늘, 이번 주, 2026-08-01~2026-08-06'),
      },
    },
    ({ period }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `${period ?? '이번 주'} 회고를 쓰려고 한다.`,
              '',
              '1. search_all_tasks로 그 기간에 끝난 작업을 찾는다(dateField=actualEnd, dateMatch=range).',
              '2. 무엇을 했는지 나열만 하지 말고, 묶이는 주제와 눈에 띄는 변화를 먼저 짚는다.',
              '3. 초안을 보여주고 내 확인을 받는다. 확인 전에는 저장하지 않는다.',
              '4. 확인되면 create_retrospective로 저장한다. 관련 작업은 taskIds로 연결하고',
              '   (검색 결과의 id를 쓴다, taskNumber가 아니다) 주제를 태그로 남긴다.',
            ].join('\n'),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    'plan_project',
    {
      title: '프로젝트 정리',
      description: '보드 상태와 브리프를 함께 읽고 쌓인 곳과 멈춘 곳을 짚는다.',
      argsSchema: {
        projectId: z.string().optional().describe('생략하면 내 프로젝트를 쓴다(프로젝트가 여러 개일 때만 지정)'),
      },
    },
    ({ projectId }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              projectId ? `프로젝트 ${projectId}의 상태를 정리해줘.` : '내 프로젝트 상태를 정리해줘.',
              '',
              '1. get_project_brief로 이 프로젝트가 무엇을 목표로 하는지 먼저 읽는다.',
              '2. get_project_board로 스테이지별 분포를 본다.',
              '3. 오래 멈춰 있는 작업을 찾는다(sortBy=updated, sortOrder=asc).',
              '4. 어디에 일이 쌓였는지, 무엇이 막혀 있는지(list_task_relations의 dependsOn),',
              '   지금 손대면 좋을 것 두세 가지를 제안한다.',
              '',
              '내 확인 없이 작업을 옮기거나 고치지 않는다.',
            ].join('\n'),
          },
        },
      ],
    }),
  );
}
