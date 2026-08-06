import { ToodooriApiError, type ToodooriClient } from './client.js';

interface SubProjectSummary {
  id: string;
  name?: string;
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
    private readonly api: ToodooriClient,
    private readonly ttlMs = 60_000,
  ) {}

  private async list(projectId: string): Promise<SubProjectSummary[]> {
    const hit = this.cache.get(projectId);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.items;

    const raw = await this.api.get<unknown>(`/projects/${projectId}/sub-projects`, { includeArchived: true });
    const items = Array.isArray(raw) ? (raw as SubProjectSummary[]) : [];
    this.cache.set(projectId, { at: Date.now(), items });
    return items;
  }

  /** 해당 프로젝트의 하위 프로젝트가 아니면 던진다. null/undefined/"none"은 통과. */
  async assertBelongs(projectId: string, subProjectId: string | null | undefined): Promise<void> {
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
