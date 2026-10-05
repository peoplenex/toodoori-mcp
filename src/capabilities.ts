import type { ToodooriApiClient } from './client.js';

/** 자격 기능 키 (서버 FEATURE_KEYS와 같은 이름) */
export type FeatureKey = 'attachment' | 'automation' | 'export' | 'statistics' | 'board_customization';

export interface AccountCapabilities {
  /** 프로필 조회에 성공했는지. 실패했으면 아무것도 막지 않는다 */
  known: boolean;
  email?: string;
  features: Partial<Record<FeatureKey, boolean>>;
  limits: Record<string, number | null>;
}

interface Profile {
  email?: string;
  permissions?: {
    features?: Partial<Record<FeatureKey, boolean>>;
    limits?: Record<string, number | null>;
  };
}

/**
 * 프로필 응답은 다른 엔드포인트와 달리 `{ success, user }` 모양이다.
 * 클라이언트의 data 언랩을 타지 않으므로 여기서 두 가지를 다 받아준다.
 */
type ProfileResponse = Profile & { user?: Profile };

/**
 * 시작할 때 계정이 무엇을 쓸 수 있는지 한 번 확인한다.
 *
 * 자격이 없는 기능의 도구를 등록해두면 LLM은 그 도구를 보고 시도했다가 403을 받는다.
 * 사용자에게는 "되는 줄 알았는데 안 되는" 경험이고, 스키마는 스키마대로 문맥을 차지한다.
 * 미리 알아두면 등록 자체를 건너뛸 수 있다.
 *
 * 실패해도 서버를 띄우는 데는 문제가 없다 - 그때는 전부 등록하고 서버 판단에 맡긴다
 * (토큰에 user:read 스코프가 없으면 이 조회부터 403이다).
 */
export async function probeCapabilities(api: ToodooriApiClient): Promise<AccountCapabilities> {
  try {
    const body = await api.get<ProfileResponse>('/user/profile');
    const profile = body?.user ?? body;
    return {
      known: true,
      email: profile?.email,
      features: profile?.permissions?.features ?? {},
      limits: profile?.permissions?.limits ?? {},
    };
  } catch {
    return { known: false, features: {}, limits: {} };
  }
}

/** 자격이 확인되지 않았으면 막지 않는다(서버가 최종 판단). */
export function hasFeature(caps: AccountCapabilities, key: FeatureKey): boolean {
  if (!caps.known) return true;
  return caps.features[key] !== false;
}
