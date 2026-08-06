import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PACKAGE_NAME, USER_AGENT, VERSION } from './version.js';

/**
 * 새 버전 확인.
 *
 * 이 서버는 사용자의 클라이언트가 npx로 띄운다. 대부분은 한 번 설정해두고 잊어버리기 때문에,
 * 새 버전이 나와도 알 방법이 없다. 서버 API가 바뀌어 옛 버전이 조용히 어긋나는 일이
 * 실제로 있었으므로(0.2.1이 두 달 동안 폐기된 필드를 보내고 있었다) 알려줄 자리가 필요하다.
 *
 * 원칙:
 * - 시작을 막지 않는다. 확인은 뒤에서 돌고, 실패하면 아무 일도 없던 것처럼 넘어간다.
 * - 자주 묻지 않는다. 결과를 6시간 캐시한다.
 * - 끌 수 있다. TOODOORI_DISABLE_UPDATE_CHECK=1.
 */

/** 캐시 유효 기간 */
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** 확인에 쓰는 시간 상한. 시작을 늦추지 않도록 짧게 잡는다 */
const CHECK_TIMEOUT_MS = 3_000;

export interface UpdateInfo {
  current: string;
  latest: string;
}

export interface UpdateCheckOptions {
  /** 레지스트리 베이스 URL (사내 레지스트리·테스트용) */
  registry?: string;
  /** 캐시 파일 경로 */
  cachePath?: string;
  /** 캐시를 무시하고 확인 */
  force?: boolean;
  currentVersion?: string;
  packageName?: string;
}

interface CacheEntry {
  checkedAt: number;
  latest: string;
}

function defaultCachePath(packageName: string): string {
  return join(tmpdir(), `${packageName.replace(/[@/]/g, '-')}-update-check.json`);
}

/**
 * semver 비교. a가 b보다 낮으면 -1, 같으면 0, 높으면 1.
 *
 * 의존성을 더하지 않으려고 직접 짠다. 릴리스 태그가 붙은 버전(1.0.0-beta.1)은
 * 정식판(1.0.0)보다 낮게 본다. 숫자로 못 읽는 값은 0으로 취급한다.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const parse = (v: string): { nums: number[]; pre: string } => {
    const [core, ...rest] = v.trim().replace(/^v/, '').split('-');
    const nums = core.split('.').map((n) => {
      const parsed = Number.parseInt(n, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
    while (nums.length < 3) nums.push(0);
    return { nums, pre: rest.join('-') };
  };

  const left = parse(a);
  const right = parse(b);

  for (let i = 0; i < 3; i++) {
    if (left.nums[i] > right.nums[i]) return 1;
    if (left.nums[i] < right.nums[i]) return -1;
  }

  // 코어가 같으면 프리릴리스가 있는 쪽이 낮다
  if (left.pre === right.pre) return 0;
  if (!left.pre) return 1;
  if (!right.pre) return -1;
  return left.pre < right.pre ? -1 : 1;
}

async function readCache(path: string): Promise<CacheEntry | null> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as CacheEntry;
    if (typeof parsed?.latest !== 'string' || typeof parsed?.checkedAt !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeCache(path: string, entry: CacheEntry): Promise<void> {
  try {
    await writeFile(path, JSON.stringify(entry), 'utf8');
  } catch {
    // 캐시를 못 써도 기능에는 지장이 없다
  }
}

/** 레지스트리에서 latest 버전을 가져온다. 실패하면 null. */
async function fetchLatest(registry: string, packageName: string): Promise<string | null> {
  // 스코프 패키지의 슬래시는 인코딩해야 한다 (@scope%2Fname)
  const path = packageName.replace('/', '%2F');
  try {
    const res = await fetch(`${registry.replace(/\/+$/, '')}/${path}/latest`, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: string };
    return typeof body.version === 'string' ? body.version : null;
  } catch {
    return null;
  }
}

/**
 * 지금 쓰는 버전보다 새 버전이 있으면 알려준다. 없으면(또는 확인 실패) null.
 *
 * 네트워크가 막힌 환경, 사내 프록시, 오프라인에서도 조용히 null을 돌려준다.
 */
export async function checkForUpdate(options: UpdateCheckOptions = {}): Promise<UpdateInfo | null> {
  if (process.env.TOODOORI_DISABLE_UPDATE_CHECK === '1') return null;

  const current = options.currentVersion ?? VERSION;
  const packageName = options.packageName ?? PACKAGE_NAME;
  const registry = options.registry ?? process.env.TOODOORI_REGISTRY_URL ?? 'https://registry.npmjs.org';
  const cachePath = options.cachePath ?? defaultCachePath(packageName);

  let latest: string | null = null;

  if (!options.force) {
    const cached = await readCache(cachePath);
    if (cached && Date.now() - cached.checkedAt < CACHE_TTL_MS) latest = cached.latest;
  }

  if (latest === null) {
    latest = await fetchLatest(registry, packageName);
    if (latest === null) return null;
    await writeCache(cachePath, { checkedAt: Date.now(), latest });
  }

  return compareVersions(current, latest) < 0 ? { current, latest } : null;
}

/** 사람과 LLM이 함께 읽을 안내 문구 */
export function updateMessage({ current, latest }: UpdateInfo, packageName = PACKAGE_NAME): string {
  return [
    `toodoori-mcp 새 버전이 있습니다: ${current} -> ${latest}.`,
    `클라이언트를 재시작하면 npx가 새 버전을 받아갑니다.`,
    `그대로면 설정의 args를 "${packageName}@latest"로 바꾸거나 npx 캐시를 비우세요.`,
    `사용자에게 이 사실을 한 번 알려주세요.`,
  ].join(' ');
}
