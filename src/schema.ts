import { homedir } from 'node:os';
import { z } from 'zod';

// ── 공통 입력 스키마 조각 (ID 계약 B1: 출처/종류 명시) ──
/**
 * 프로젝트는 사용자당 하나라서 생략할 수 있다.
 *
 * 필수로 두면 LLM이 무엇을 하든 list_projects부터 부르고, 사용자에게 물을 이유가 없는
 * 질문("어느 프로젝트요?")까지 하게 된다. 생략하면 서버가 알아서 채운다.
 */
export const projectId = z
  .string()
  .optional()
  .describe('인코딩 projectId. 생략하면 내 프로젝트가 자동으로 쓰인다(프로젝트가 여러 개일 때만 지정).');
export const taskNumber = z
  .number()
  .int()
  .min(1)
  .describe('프로젝트 내 작업 번호(전역 id 아님). 참조는 projectId#taskNumber.');
export const stageId = z
  .number()
  .int()
  .describe('raw 정수 스테이지 id. get_project_stages/get_project_board에서만 얻는다.');
export const subProjectIdStr = z
  .string()
  .describe(
    '인코딩된 subProjectId. list_sub_projects의 id에서만 얻는다. 종류가 달라도 문자열이 같을 수 있으니(프로젝트 1과 하위 프로젝트 1이 동일) projectId를 여기 넣지 않는다.',
  );

export const DATE_FIELDS = [
  'expectedStart',
  'expectedEnd',
  'actualStart',
  'actualEnd',
  'created',
  'updated',
  'archived',
] as const;
export const SORT_FIELDS = [
  'created',
  'updated',
  'priority',
  'taskNumber',
  'title',
  'archived',
  'expectedStart',
  'expectedEnd',
  'actualStart',
  'actualEnd',
] as const;
export const DATE_MATCH = ['range', 'null', 'notNull', 'rangeOrNull'] as const;

/** 읽기 도구의 본문 처리 방식 선택 */
export const contentModeParam = z
  .enum(['preview', 'full', 'none'])
  .optional()
  .describe('본문 처리: preview=앞 200자(기본), full=markdown 전문, none=본문 제외');

/** 텍스트로 디코드해 반환할 MIME (그 외는 바이너리 → 다운로드 URL 반환) */
export const TEXT_MIME = /^text\/|^application\/(json|xml|x-yaml|yaml|x-ndjson|javascript)\b|\+xml$|\+json$/i;

/**
 * 검색 기본 페이지 크기.
 *
 * 서버 기본값은 50이라 LLM이 무심코 부르면 작업 50건이 한 번에 딸려온다.
 * 대부분의 질문은 상위 몇 건이면 답이 되므로 낮춰 잡고, 필요하면 limit/page로 늘린다.
 */
export const DEFAULT_SEARCH_LIMIT = 20;

/** 검색 공통 필터(전역/프로젝트별 공유) */
export const searchCommon = {
  keyword: z.string().optional().describe('제목·내용 키워드(부분 일치)'),
  priorities: z.array(z.number().int()).optional().describe('우선순위 목록(1~5, OR)'),
  labelIds: z.array(z.number().int()).optional().describe('raw labelId 목록(OR). list_labels에서 획득'),
  dateField: z.enum(DATE_FIELDS).optional().describe('날짜 필터 대상(마감일=expectedEnd)'),
  dateFrom: z.string().optional().describe('시작 일시(ISO 8601 date 또는 date-time)'),
  dateTo: z.string().optional().describe('종료 일시(ISO 8601 date 또는 date-time)'),
  dateMatch: z
    .enum(DATE_MATCH)
    .optional()
    .describe('range(기간)/null(마감없음 IS NULL)/notNull(있음)/rangeOrNull(기간 내 또는 없음). dateField와 함께'),
  includeArchived: z.boolean().optional(),
  archivedOnly: z.boolean().optional(),
  includeDeleted: z.boolean().optional(),
  page: z.number().int().min(1).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('페이지당 항목 수(기본 20, 최대 100). 더 필요하면 page로 넘긴다'),
  sortBy: z.enum(SORT_FIELDS).optional().describe('정렬 필드(expected*/actual*는 날짜순, NULL은 뒤로)'),
  sortOrder: z.enum(['asc', 'desc']).optional(),
};

/** 선행 `~`/`~/`를 홈 디렉터리로 확장한다(셸이 아닌 직접 호출 시 ~는 확장되지 않으므로). */
export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? homedir() + p.slice(1) : p;
}
