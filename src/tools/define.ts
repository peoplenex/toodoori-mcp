import type { McpServer, ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { ZodRawShape } from 'zod';
import { fail } from '../result.js';

/**
 * 도구 표시 이름.
 *
 * MCP 클라이언트는 승인 대화상자와 도구 목록에 title을 보여준다. title이 없으면
 * 사용자는 `trigger_schedule_automations` 같은 식별자를 읽고 판단해야 한다.
 * 무엇을 승인하는지가 한국어로 보이는 편이 낫다.
 */
const TITLES: Record<string, string> = {
  // 프로젝트·스테이지
  list_projects: '프로젝트 목록',
  get_project_board: '프로젝트 보드 조회',
  get_project_stages: '스테이지 목록',
  // 작업 조회
  search_all_tasks: '전체 작업 검색',
  search_tasks: '프로젝트 작업 검색',
  get_task: '작업 상세 조회',
  get_archive_stats: '보관함 통계',
  // 작업 변경
  create_task: '작업 생성',
  update_task: '작업 수정',
  move_task: '작업 이동',
  move_tasks: '작업 일괄 이동',
  archive_task: '작업 보관',
  archive_tasks: '작업 일괄 보관',
  unarchive_task: '작업 보관 해제',
  unarchive_tasks: '작업 일괄 보관 해제',
  restore_tasks: '삭제 작업 복원',
  delete_task: '작업 삭제',
  create_checklist_item: '체크리스트 추가',
  update_checklist_item: '체크리스트 수정',
  create_task_note: '작업 노트 추가',
  // 라벨
  list_labels: '라벨 목록',
  create_label: '라벨 생성',
  update_task_labels: '작업 라벨 변경',
  // 하위 프로젝트
  list_sub_projects: '하위 프로젝트 목록',
  get_sub_project: '하위 프로젝트 상세',
  update_sub_project: '하위 프로젝트 수정',
  list_sub_project_notes: '하위 프로젝트 노트 목록',
  create_sub_project_note: '하위 프로젝트 노트 추가',
  update_sub_project_note: '하위 프로젝트 노트 수정',
  delete_sub_project_note: '하위 프로젝트 노트 삭제',
  // 첨부
  upload_task_attachment: '작업 첨부 업로드',
  read_attachment: '작업 첨부 읽기',
  // 회고
  list_retrospectives: '회고 목록·검색',
  get_retrospective: '회고 상세',
  create_retrospective: '회고 작성',
  update_retrospective: '회고 수정',
  delete_retrospective: '회고 삭제',
  export_retrospective: '회고 markdown 내보내기',
  attach_file_to_retrospective: '회고 첨부 추가',
  get_retrospective_attachment_url: '회고 첨부 URL 발급',
  // 브리프·관계·외부 링크
  get_project_brief: '프로젝트 브리프 조회',
  update_project_brief: '프로젝트 브리프 저장',
  list_task_relations: '작업 관계 목록',
  create_task_relation: '작업 관계 생성',
  delete_task_relation: '작업 관계 삭제',
  resolve_external_issue: '외부 이슈 조회',
  add_task_external_link: '외부 링크 연결',
  delete_task_external_link: '외부 링크 삭제',
  // 통계
  get_project_statistics: '프로젝트 통계',
  // 자동화
  list_automations: '자동화 규칙 목록',
  get_automation: '자동화 규칙 상세',
  create_automation: '자동화 규칙 생성',
  update_automation: '자동화 규칙 수정',
  toggle_automation: '자동화 규칙 켜기/끄기',
  delete_automation: '자동화 규칙 삭제',
  trigger_automation: '자동화 규칙 실행',
  trigger_schedule_automations: '스케줄 규칙 일괄 실행',
  // 내보내기
  export_tasks: '작업 내보내기',
  list_export_templates: '내보내기 템플릿 목록',
  create_export_template: '내보내기 템플릿 생성',
  update_export_template: '내보내기 템플릿 수정',
  delete_export_template: '내보내기 템플릿 삭제',
  preview_export_template: '내보내기 템플릿 미리보기',
};

/**
 * 같은 인자로 다시 불러도 결과가 달라지지 않는 도구.
 *
 * 클라이언트가 재시도 여부를 판단하는 데 쓴다. 생성 계열은 결정적 멱등성 키로
 * 2분 안에서만 합쳐지므로 여기 넣지 않는다.
 */
const IDEMPOTENT = new Set([
  'update_task',
  'move_task',
  'move_tasks',
  'archive_task',
  'archive_tasks',
  'unarchive_task',
  'unarchive_tasks',
  'update_checklist_item',
  'update_task_labels',
  'update_sub_project',
  'update_sub_project_note',
  'update_project_brief',
  'update_retrospective',
  'update_automation',
  'update_export_template',
  'delete_task',
  'delete_retrospective',
  'delete_task_relation',
  'delete_sub_project_note',
  'delete_automation',
  'delete_export_template',
  'delete_task_external_link',
]);

/**
 * 프로젝트 자동 선택기.
 *
 * projectId를 받는 도구가 30개가 넘는데, 프로젝트는 사용자당 하나다. 핸들러마다
 * 채우는 코드를 넣으면 빠뜨리는 곳이 생기므로 등록 지점 한 곳에서 처리한다.
 * tools/index.ts가 서버를 만들 때 넣어 준다.
 */
let projectResolver: { resolve(given?: string | null): Promise<string> } | null = null;

export function setProjectResolver(resolver: { resolve(given?: string | null): Promise<string> } | null): void {
  projectResolver = resolver;
}

/**
 * registerTool을 감싸 annotations를 채우고, projectId를 대신 메운다.
 *
 * 도구마다 손으로 적으면 빠뜨리기 쉽고, 이름과 설명이 흩어져 있으면 표기가
 * 갈린다. 표시 이름은 한곳에 모아두고 등록 시점에 합친다.
 */
export function defineTool<Args extends ZodRawShape>(
  server: McpServer,
  name: string,
  config: { description: string; inputSchema?: Args; annotations?: ToolAnnotations },
  handler: ToolCallback<Args>,
): void {
  const annotations: ToolAnnotations = {
    title: TITLES[name] ?? name,
    // 이 서버는 toodoori API 하나만 본다. 외부 세계를 헤집지 않는다.
    openWorldHint: false,
    ...(IDEMPOTENT.has(name) ? { idempotentHint: true } : {}),
    ...(config.annotations ?? {}),
  };

  // projectId를 받는 도구는 호출 직전에 빈 값을 채운다.
  const takesProject = Boolean(config.inputSchema && 'projectId' in config.inputSchema);
  const wrapped = takesProject ? (withResolvedProject(handler) as ToolCallback<Args>) : handler;

  server.registerTool(name, { ...config, annotations }, wrapped);
}

/**
 * projectId가 비어 있으면 채워서 원래 핸들러를 부른다.
 *
 * 프로젝트가 없거나 여러 개면 선택기가 던진다. 그대로 새어 나가면 SDK 수준 오류가 되어
 * code·hint가 사라지므로, 도구 오류 형식(fail)으로 바꿔 LLM이 읽게 한다.
 */
function withResolvedProject<Args extends ZodRawShape>(handler: ToolCallback<Args>): ToolCallback<Args> {
  return (async (args: Record<string, unknown>, extra: unknown) => {
    if (projectResolver) {
      try {
        args.projectId = await projectResolver.resolve(args.projectId as string | undefined);
      } catch (e) {
        return fail(e);
      }
    }
    return (handler as (a: unknown, e: unknown) => unknown)(args, extra);
  }) as ToolCallback<Args>;
}

/** 표시 이름이 빠진 도구를 찾는다(테스트에서 사용). */
export function knownToolTitles(): Record<string, string> {
  return TITLES;
}
