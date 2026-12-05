import { ToodooriApiError, type ToodooriApiClient } from './client.js';
import { apiPath } from './path.js';

interface SubProjectSummary {
  id: string;
  name?: string;
}

interface ProjectSummary {
  id: string;
  name?: string;
}

/**
 * 프로젝트 자동 선택.
 *
 * 프로젝트는 사용자당 하나다. 그런데 도구 대부분이 projectId를 필수로 받고 있어서,
 * LLM은 무엇을 하든 list_projects를 먼저 부른 다음에야 본 작업에 들어갔다.
 * 사용자에게도 "어느 프로젝트요?"라고 물을 이유가 없는 질문을 하게 된다.
 *
 * 그래서 projectId를 생략할 수 있게 하고, 생략하면 여기서 채운다. 목록은 짧게
 * 캐시하므로 세션당 요청 한 번이면 된다. 프로젝트가 여러 개인 계정에서는 고를 수
 * 있는 값을 알려주며 지정을 요구한다.
 */
export class ProjectResolver {
  private cache: { at: number; items: ProjectSummary[] } | null = null;

  constructor(
    private readonly api: ToodooriApiClient,
    private readonly ttlMs = 300_000,
  ) {}

  private async list(): Promise<ProjectSummary[]> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.items;

    const raw = await this.api.get<unknown>('/projects');
    const items = Array.isArray(raw) ? (raw as ProjectSummary[]) : [];
    this.cache = { at: Date.now(), items };
    return items;
  }

  /** 주어진 값이 있으면 그대로, 없으면 내 프로젝트 하나를 찾아 채운다. */
  async resolve(given?: string | null): Promise<string> {
    if (given) return given;

    const items = await this.list();
    if (items.length === 1) return items[0].id;

    if (items.length === 0) {
      throw new ToodooriApiError(
        404,
        'PROJECT_NOT_FOUND',
        '이 계정에 프로젝트가 없습니다.',
        'toodoori 웹에서 프로젝트를 먼저 만든 뒤 다시 시도하세요.',
      );
    }

    const choices = items.map((item) => `${item.id}(${item.name ?? '이름없음'})`).join(', ');
    throw new ToodooriApiError(
      400,
      'PROJECT_AMBIGUOUS',
      `프로젝트가 여러 개라 하나를 고르셔야 합니다. projectId 후보: ${choices}`,
      '어느 프로젝트인지 사용자에게 확인한 뒤 projectId를 지정해 다시 부르세요.',
    );
  }
}

/**
 * 하위 프로젝트 소속 검사.
 *
 * 인코딩 id는 종류별로 값이 겹친다. 실제로 프로젝트 1과 하위 프로젝트 1이 똑같이
 * "UkLWZg"다. 그래서 LLM이 subProjectId 자리에 projectId를 넣어도 404가 아니라
 * 엉뚱한 개체로 통과할 수 있다. 조용히 다른 하위 프로젝트에 작업이 꽂히는 셈이다.
 *
 * 목록을 짧게 캐시해두고, 그 프로젝트의 하위 프로젝트가 맞는지 먼저 확인한다.
 * 틀리면 고를 수 있는 값을 함께 돌려줘 LLM이 스스로 고치게 한다.
 */
export class SubProjectIndex {
  private readonly cache = new Map<string, { at: number; items: SubProjectSummary[] }>();

  constructor(
    private readonly api: ToodooriApiClient,
    private readonly ttlMs = 60_000,
  ) {}

  private async list(projectId: string): Promise<SubProjectSummary[]> {
    const hit = this.cache.get(projectId);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.items;

    const raw = await this.api.get<unknown>(apiPath`/projects/${projectId}/sub-projects`, { includeArchived: true });
    const items = Array.isArray(raw) ? (raw as SubProjectSummary[]) : [];
    this.cache.set(projectId, { at: Date.now(), items });
    return items;
  }

  /**
   * 해당 프로젝트의 하위 프로젝트가 아니면 던진다. null/undefined/"none"은 통과.
   *
   * projectId는 등록 지점(defineTool)에서 이미 채워져 들어오지만, 선택기가 꺼져 있는
   * 경로도 있을 수 있어 비어 있으면 검사를 건너뛴다.
   */
  async assertBelongs(projectId: string | undefined, subProjectId: string | null | undefined): Promise<void> {
    if (!projectId) return;
    if (subProjectId === null || subProjectId === undefined || subProjectId === 'none') return;

    let items: SubProjectSummary[];
    try {
      items = await this.list(projectId);
    } catch {
      return; // 목록 조회가 안 되면 검사를 건너뛴다(서버가 최종 판단)
    }
    if (items.some((item) => item.id === subProjectId)) return;

    const choices = items.map((item) => `${item.id}(${item.name ?? '이름없음'})`).join(', ') || '없음';
    throw new ToodooriApiError(
      400,
      'SUB_PROJECT_MISMATCH',
      `subProjectId "${subProjectId}"는 이 프로젝트의 하위 프로젝트가 아닙니다. 이 프로젝트에서 고를 수 있는 값: ${choices}`,
      'projectId를 subProjectId 자리에 넣지 않았는지 확인하세요. 인코딩 id는 종류가 달라도 문자열이 같을 수 있습니다.',
    );
  }
}
