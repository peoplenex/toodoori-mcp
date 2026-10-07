/**
 * 읽기 도구 결과에 투두리 화면 주소 `webUrl`을 싣는다 (요청서 C 1부).
 *
 * 링크 형식의 원본은 Web이고(apps/web ... mcp-link-contract.test.ts), 여기서는 그 계약대로
 * 주소만 만든다. 링크 빌더는 웹 주소와 id만 받는 순수 함수다. 값이 없으면 주소를 지어내지
 * 않고 webUrl을 뺀다. 틀린 주소는 "성공한 것처럼 보이는" 실패라 가장 나쁘다(HOW-MCP-WORKS 4-1).
 *
 * projectId와 subProjectId는 API가 준 인코딩 문자열을 그대로 쓴다. 회고 id는 raw 정수다.
 * 앱 라우트에는 `/en` 접두사를 붙이지 않는다(붙으면 홈으로 간다).
 */

/** API origin이 로컬 개발 주소면 true. 이때는 로컬 데이터로 운영 링크를 만들지 않도록 링크를 끈다. */
export function isLocalhostOrigin(origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname;
  } catch {
    return false;
  }
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

// --- 링크 빌더(순수 함수) ------------------------------------------------------

const taskUrl = (webBase: string, projectId: string, taskNumber: number, archived: boolean): string =>
  archived
    ? `${webBase}/archive?projectId=${projectId}&task=${taskNumber}`
    : `${webBase}/project/${projectId}?task=${taskNumber}`;

const boardUrl = (webBase: string, projectId: string): string => `${webBase}/project/${projectId}`;

const archiveUrl = (webBase: string, projectId: string): string => `${webBase}/archive?projectId=${projectId}`;

const statisticsUrl = (webBase: string, projectId: string): string => `${webBase}/project/${projectId}?view=statistics`;

const statisticsPeriodUrl = (webBase: string, projectId: string, from: string, to: string): string =>
  `${webBase}/project/${projectId}?view=statistics&period=custom&from=${from}&to=${to}`;

const fabricUrl = (webBase: string, projectId: string): string => `${webBase}/project/${projectId}?view=fabric`;

const subProjectUrl = (webBase: string, projectId: string, encodedSubProjectId: string): string =>
  `${webBase}/project/${projectId}?subProjectId=${encodedSubProjectId}&view=full`;

const retrospectivesUrl = (webBase: string): string => `${webBase}/retrospectives`;

const retrospectiveUrl = (webBase: string, retrospectiveId: number): string =>
  `${webBase}/retrospectives/${retrospectiveId}`;

// --- 값 꺼내기 도우미 ----------------------------------------------------------

type Args = Record<string, unknown>;

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function int(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

// --- 도구별 enrich -------------------------------------------------------------

/**
 * 도구 결과 데이터에 webUrl을 싣는다. 데이터 객체를 그 자리에서 고치고 그대로 돌려준다.
 * 링크를 만들 값이 없으면 아무것도 더하지 않는다.
 */
export type LinkEnricher = (webBase: string, args: Args, data: unknown) => unknown;

function enrichTaskRow(webBase: string, row: Record<string, unknown>, fallbackProjectId?: string): void {
  const projectId = str(row.projectId) ?? fallbackProjectId;
  const taskNumber = int(row.taskNumber);
  if (projectId && taskNumber !== undefined) {
    row.webUrl = taskUrl(webBase, projectId, taskNumber, Boolean(row.archivedAt));
  }
}

export const LINK_ENRICHERS: Record<string, LinkEnricher> = {
  get_task(webBase, args, data) {
    const obj = asObject(data);
    if (obj) enrichTaskRow(webBase, obj, str(args.projectId));
    return data;
  },
  search_tasks: enrichSearch,
  search_all_tasks: enrichSearch,
  get_project_board(webBase, args, data) {
    const obj = asObject(data);
    const projectId = str(args.projectId) ?? str(obj?.projectId);
    if (obj && projectId) obj.webUrl = boardUrl(webBase, projectId);
    return data;
  },
  get_project_brief(webBase, args, data) {
    // 브리프가 없으면 data는 null이다. 그때는 링크를 싣지 않는다.
    const obj = asObject(data);
    const projectId = str(args.projectId) ?? str(obj?.projectId);
    if (obj && projectId) obj.webUrl = boardUrl(webBase, projectId);
    return data;
  },
  get_archive_stats(webBase, args, data) {
    const obj = asObject(data);
    const projectId = str(args.projectId) ?? str(obj?.projectId);
    if (obj && projectId) obj.webUrl = archiveUrl(webBase, projectId);
    return data;
  },
  get_project_statistics(webBase, args, data) {
    const obj = asObject(data);
    const projectId = str(args.projectId) ?? str(obj?.projectId);
    if (!obj || !projectId) return data;
    const kind = str(args.kind);
    const from = str(args.from);
    const to = str(args.to);
    if (kind === 'let-go') obj.webUrl = fabricUrl(webBase, projectId);
    else if (kind === 'daily-history' && from && to) obj.webUrl = statisticsPeriodUrl(webBase, projectId, from, to);
    else obj.webUrl = statisticsUrl(webBase, projectId);
    return data;
  },
  get_sub_project(webBase, _args, data) {
    const obj = asObject(data);
    const projectId = str(obj?.projectId);
    const subProjectId = str(obj?.id);
    if (obj && projectId && subProjectId) obj.webUrl = subProjectUrl(webBase, projectId, subProjectId);
    return data;
  },
  list_retrospectives(webBase, _args, data) {
    const obj = asObject(data);
    if (!obj) return data;
    obj.webUrl = retrospectivesUrl(webBase);
    if (Array.isArray(obj.items)) {
      for (const item of obj.items) {
        const row = asObject(item);
        const id = int(row?.id);
        if (row && id !== undefined) row.webUrl = retrospectiveUrl(webBase, id);
      }
    }
    return data;
  },
  get_retrospective(webBase, _args, data) {
    const obj = asObject(data);
    const id = int(obj?.id);
    if (obj && id !== undefined) obj.webUrl = retrospectiveUrl(webBase, id);
    return data;
  },
};

function enrichSearch(webBase: string, args: Args, data: unknown): unknown {
  const obj = asObject(data);
  if (obj && Array.isArray(obj.tasks)) {
    for (const task of obj.tasks) {
      const row = asObject(task);
      if (row) enrichTaskRow(webBase, row, str(args.projectId));
    }
  }
  return data;
}
