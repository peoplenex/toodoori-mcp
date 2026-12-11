import type { ToolCallback } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { ZodRawShape } from 'zod';
import { fail } from '../result.js';
import type { ProjectResolver } from '../lookup.js';
import type { NoticeBox } from '../notice.js';
import type { ToolContext } from './context.js';
import { LINK_ENRICHERS, type LinkEnricher } from '../links.js';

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
  // 지금
  list_moments: '지금 목록',
  create_moment: '지금 남기기',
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
 * 투두리 밖의 서비스에 닿는 도구.
 *
 * resolve_external_issue는 서버가 사용자의 Jira에 이슈를 조회한다. add_task_external_link는
 * URL에서 이슈 키만 읽어 저장하므로 밖으로 나가지 않는다.
 */
const OPEN_WORLD = new Set(['resolve_external_issue']);

/**
 * 도구가 데이터에 하는 일.
 *
 * - read: 읽기만 한다 -> readOnlyHint true
 * - additive: 새로 더하기만 한다 -> readOnlyHint false, destructiveHint false
 * - destructive: 기존 값을 바꾸거나 지운다 -> readOnlyHint false, destructiveHint true
 *
 * MCP는 생략한 readOnlyHint를 false로, 생략한 destructiveHint를 true로 읽는다. 예전에는
 * 쓰기 도구에 둘 다 적지 않아서 create_task도 기존 데이터를 지울 수 있는 도구로 보였다.
 * 보관, 이동, 복원처럼 되돌릴 수 있는 변경도 기존 값을 바꾸므로 destructive로 둔다.
 * 이 표에 없는 도구는 등록할 때 던진다(빠뜨리면 서버가 뜨지 않는다).
 */
type Effect = 'read' | 'additive' | 'destructive';

const EFFECTS: Record<string, Effect> = {
  // 프로젝트·스테이지
  list_projects: 'read',
  get_project_board: 'read',
  get_project_stages: 'read',
  // 작업 조회
  search_all_tasks: 'read',
  search_tasks: 'read',
  get_task: 'read',
  get_archive_stats: 'read',
  // 작업 변경
  create_task: 'additive',
  update_task: 'destructive',
  move_task: 'destructive',
  move_tasks: 'destructive',
  archive_task: 'destructive',
  archive_tasks: 'destructive',
  unarchive_task: 'destructive',
  unarchive_tasks: 'destructive',
  restore_tasks: 'destructive',
  delete_task: 'destructive',
  create_checklist_item: 'additive',
  update_checklist_item: 'destructive',
  create_task_note: 'additive',
  // 라벨
  list_labels: 'read',
  create_label: 'additive',
  update_task_labels: 'destructive',
  // 하위 프로젝트
  list_sub_projects: 'read',
  get_sub_project: 'read',
  update_sub_project: 'destructive',
  list_sub_project_notes: 'read',
  create_sub_project_note: 'additive',
  update_sub_project_note: 'destructive',
  delete_sub_project_note: 'destructive',
  // 첨부
  upload_task_attachment: 'additive',
  read_attachment: 'read',
  // 회고
  list_retrospectives: 'read',
  get_retrospective: 'read',
  create_retrospective: 'additive',
  update_retrospective: 'destructive',
  delete_retrospective: 'destructive',
  export_retrospective: 'read',
  attach_file_to_retrospective: 'additive',
  get_retrospective_attachment_url: 'read',
  // 지금. 남기기는 새 기록을 더하기만 한다
  list_moments: 'read',
  create_moment: 'additive',
  // 브리프·관계·외부 링크
  get_project_brief: 'read',
  update_project_brief: 'destructive',
  list_task_relations: 'read',
  create_task_relation: 'additive',
  delete_task_relation: 'destructive',
  resolve_external_issue: 'read',
  add_task_external_link: 'additive',
  delete_task_external_link: 'destructive',
  // 통계
  get_project_statistics: 'read',
  // 자동화. 실행은 규칙의 동작이 작업을 바꾸므로 destructive다.
  // 만들기도 destructive다. 새 규칙은 기본으로 켜져 사람이 보지 않는 사이에 여러 작업을 바꾼다.
  list_automations: 'read',
  get_automation: 'read',
  create_automation: 'destructive',
  update_automation: 'destructive',
  toggle_automation: 'destructive',
  delete_automation: 'destructive',
  trigger_automation: 'destructive',
  trigger_schedule_automations: 'destructive',
  // 내보내기. 템플릿 만들기는 isDefault: true면 기존 기본 템플릿을 해제하므로 destructive다
  export_tasks: 'read',
  list_export_templates: 'read',
  create_export_template: 'destructive',
  update_export_template: 'destructive',
  delete_export_template: 'destructive',
  preview_export_template: 'read',
};

/**
 * registerTool을 감싸 annotations를 채우고, projectId를 대신 메운다.
 *
 * 도구마다 손으로 적으면 빠뜨리기 쉽고, 이름과 설명이 흩어져 있으면 표기가
 * 갈린다. 표시 이름과 효과는 한곳에 모아두고 등록 시점에 합친다.
 */
export function defineTool<Args extends ZodRawShape>(
  ctx: ToolContext,
  name: string,
  config: { description: string; inputSchema?: Args },
  handler: ToolCallback<Args>,
): void {
  const effect = EFFECTS[name];
  if (!effect) throw new Error(`[toodoori-mcp] ${name}의 효과(read, additive, destructive)가 정해지지 않았습니다.`);

  // 읽기만 허용된 연결에는 바꾸는 도구를 보여주지 않는다. 있으면 시도했다가 403을 받는다.
  if (ctx.readOnly && effect !== 'read') return;

  const annotations: ToolAnnotations = {
    title: TITLES[name] ?? name,
    readOnlyHint: effect === 'read',
    destructiveHint: effect === 'destructive',
    // 멱등 표시는 바꾸는 도구에만 뜻이 있다
    ...(effect === 'read' ? {} : { idempotentHint: IDEMPOTENT.has(name) }),
    // 이 서버는 toodoori API 하나만 본다. 다만 OPEN_WORLD 도구는 서버를 거쳐 사용자의 외부 서비스(Jira)를 조회한다.
    openWorldHint: OPEN_WORLD.has(name),
  };

  // projectId를 받는 도구는 호출 직전에 빈 값을 채운다.
  const takesProject = Boolean(config.inputSchema && 'projectId' in config.inputSchema);
  let wrapped = takesProject ? (withResolvedProject(ctx.projects, handler) as ToolCallback<Args>) : handler;
  if (ctx.notices) wrapped = withNotice(ctx.notices, wrapped);
  // 웹 주소가 있고 이 도구에 링크 빌더가 있으면 결과에 webUrl을 싣는다.
  // withResolvedProject가 채운 projectId를 쓰려면 그 뒤(바깥)에서 감싼다.
  const enricher = ctx.webBase ? LINK_ENRICHERS[name] : undefined;
  if (ctx.webBase && enricher) wrapped = withLinks(ctx.webBase, enricher, wrapped);

  ctx.server.registerTool(name, { ...config, annotations }, wrapped);
}

/**
 * projectId가 비어 있으면 채워서 원래 핸들러를 부른다.
 *
 * 프로젝트는 사용자당 하나다. projectId를 받는 도구가 30개가 넘어서, 핸들러마다 채우는
 * 코드를 넣으면 빠뜨리는 곳이 생기므로 등록 지점 한 곳에서 처리한다.
 * 프로젝트가 없거나 여러 개면 선택기가 던진다. 그대로 새어 나가면 SDK 수준 오류가 되어
 * code·hint가 사라지므로, 도구 오류 형식(fail)으로 바꿔 LLM이 읽게 한다.
 */
function withResolvedProject<Args extends ZodRawShape>(
  projects: ProjectResolver,
  handler: ToolCallback<Args>,
): ToolCallback<Args> {
  return (async (args: Record<string, unknown>, extra: unknown) => {
    try {
      args.projectId = await projects.resolve(args.projectId as string | undefined);
    } catch (e) {
      return fail(e);
    }
    return (handler as (a: unknown, e: unknown) => unknown)(args, extra);
  }) as ToolCallback<Args>;
}

/** 대기 중인 알림을 결과 뒤에 별도 블록으로 붙인다(본문 JSON은 그대로). 오류 결과에도 붙는다. */
function withNotice<Args extends ZodRawShape>(notices: NoticeBox, handler: ToolCallback<Args>): ToolCallback<Args> {
  return (async (args: unknown, extra: unknown) => {
    const result = (await (handler as (a: unknown, e: unknown) => unknown)(args, extra)) as CallToolResult;
    const notice = notices.take();
    if (notice) result.content.push({ type: 'text', text: notice });
    return result;
  }) as ToolCallback<Args>;
}

/**
 * 결과 데이터(첫 text 블록)에 webUrl을 싣는다. 본문 JSON 모양만 바꾸고 블록 수는 늘리지 않는다.
 *
 * run()이 핸들러 안에서 이미 직렬화하므로 여기서 한 번 파싱해 링크를 더한 뒤 다시 직렬화한다.
 * 오류 결과(isError), text가 아닌 블록, JSON이 아닌 결과(예: 내보내기 markdown)는 그대로 둔다.
 * projectId를 쓰는 링크는 withResolvedProject가 args에 채운 값을 읽는다.
 */
function withLinks<Args extends ZodRawShape>(
  webBase: string,
  enrich: LinkEnricher,
  handler: ToolCallback<Args>,
): ToolCallback<Args> {
  return (async (args: Record<string, unknown>, extra: unknown) => {
    const result = (await (handler as (a: unknown, e: unknown) => unknown)(args, extra)) as CallToolResult;
    if (result.isError) return result;
    const block = result.content[0];
    if (!block || block.type !== 'text') return result;
    let data: unknown;
    try {
      data = JSON.parse(block.text);
    } catch {
      return result; // 문자열 결과 등 JSON이 아니면 건드리지 않는다
    }
    block.text = JSON.stringify(enrich(webBase, args, data));
    return result;
  }) as ToolCallback<Args>;
}

/** 표시 이름이 빠진 도구를 찾는다(테스트에서 사용). */
export function knownToolTitles(): Record<string, string> {
  return TITLES;
}

/** 효과가 정해진 도구 이름과 효과(테스트에서 사용). */
export function knownToolEffects(): Record<string, Effect> {
  return EFFECTS;
}
