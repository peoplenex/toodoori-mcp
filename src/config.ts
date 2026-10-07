/**
 * 환경 설정.
 *
 * - TOODOORI_PAT          (필수) 개인 액세스 토큰 `tdr_pat_...`
 * - TOODOORI_API_BASE     (선택) API 베이스. 기본 로컬 dev `http://localhost:3100`.
 *                          운영은 `https://api.toodoori.com` 으로 지정.
 * - TOODOORI_WEB_BASE     (선택) 투두리 화면 주소. 기본 `https://toodoori.com`.
 *                          읽기 도구 결과의 webUrl 링크 앞부분. API_BASE가 localhost면 링크를 싣지 않는다.
 * - TOODOORI_TIMEOUT_MS   (선택) 요청 하나의 제한 시간(기본 30000)
 * - TOODOORI_MAX_RETRIES  (선택) 일시 오류 재시도 횟수(기본 2)
 * - TOODOORI_TOOLSETS     (선택) 등록할 도구군을 쉼표로 지정(미지정 시 쓸 수 있는 전부)
 * - TOODOORI_UPLOAD_ROOTS (선택) 업로드 허용 디렉터리를 콜론으로 구분(미지정 시 위험 경로만 차단)
 *
 * 아래 둘은 update-check.ts가 직접 읽는다(설정 객체를 거치지 않는 독립 관심사).
 * - TOODOORI_DISABLE_UPDATE_CHECK=1 새 버전 확인을 끈다
 * - TOODOORI_REGISTRY_URL   (선택) 버전 확인에 쓸 레지스트리(기본 https://registry.npmjs.org)
 */
export interface McpConfig {
  /** PAT (Authorization: Bearer) */
  pat: string;
  /** `/api/v1` 까지 포함한 최종 베이스 URL */
  apiBase: string;
  /** 원본 베이스(로그/표시용) */
  origin: string;
  /** 투두리 화면 주소(webUrl 링크 앞부분). 끝의 `/`는 제거 */
  webBase: string;
  /** 요청 하나의 제한 시간 (ms) */
  timeoutMs: number;
  /** 일시 오류(네트워크·429·5xx) 재시도 횟수 */
  maxRetries: number;
  /** 등록할 도구군. 비어 있으면 제한 없음 */
  toolsets: string[];
  /** 업로드 허용 루트. 비어 있으면 경로 제한 없음(위험 경로 차단은 항상 적용) */
  uploadRoots: string[];
}

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function list(name: string, separator: string): string[] {
  return (process.env[name]?.trim() || '')
    .split(separator)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(): McpConfig {
  const pat = process.env.TOODOORI_PAT?.trim();
  if (!pat) {
    throw new Error('TOODOORI_PAT 환경변수가 필요합니다. MCP 클라이언트 설정의 env에 PAT(tdr_pat_...)를 넣으세요.');
  }

  const origin = (process.env.TOODOORI_API_BASE?.trim() || 'http://localhost:3100').replace(/\/+$/, '');
  const apiBase = `${origin}/api/v1`;
  const webBase = (process.env.TOODOORI_WEB_BASE?.trim() || 'https://toodoori.com').replace(/\/+$/, '');

  return {
    pat,
    apiBase,
    origin,
    webBase,
    timeoutMs: num('TOODOORI_TIMEOUT_MS', 30_000, 1_000, 300_000),
    maxRetries: num('TOODOORI_MAX_RETRIES', 2, 0, 5),
    toolsets: list('TOODOORI_TOOLSETS', ','),
    uploadRoots: list('TOODOORI_UPLOAD_ROOTS', ':'),
  };
}
