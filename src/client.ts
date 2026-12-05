import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { USER_AGENT } from './version.js';

/**
 * toodoori API 에러, 서버의 단일 에러 엔벨로프(C2) `{ success:false, error, code }`를 보존한다.
 * MCP 도구는 이 정보를 그대로 LLM에 전달해 `code`로 자가 교정하게 한다.
 */
export class ToodooriApiError extends Error {
  constructor(
    public status: number,
    public code: string | undefined,
    message: string,
    /** 다음에 무엇을 하면 되는지. 서버 메시지만으로는 원인을 좁히기 어려울 때 붙인다 */
    public hint?: string,
  ) {
    super(message);
    this.name = 'ToodooriApiError';
  }
}

/**
 * 상태·코드로 해결 방향을 붙인다.
 *
 * 서버 메시지는 "유효하지 않거나 만료된 액세스 토큰입니다" 처럼 사실만 말한다.
 * LLM은 그다음에 무엇을 해야 하는지 모른 채 같은 호출을 반복하거나 사용자에게
 * 막연히 되묻는다. 원인이 갈리는 지점마다 한 줄씩 붙여 준다.
 */
export function hintFor(
  status: number,
  code: string | undefined,
  origin: string,
  mode: ClientMode = 'local',
): string | undefined {
  // 위임 자격(PAT, AI 앱 연결)에는 열리지 않은 경로. id 실수로 읽고 고쳐 반복하지 않게 403 안내보다 먼저 본다.
  if (code === 'DELEGATED_CREDENTIAL_NOT_ALLOWED') {
    return '이 작업은 투두리 화면에서 사용자가 직접 해야 합니다(PAT와 AI 앱 연결에는 열려 있지 않음). 다시 시도하지 말고 사용자에게 알리세요.';
  }
  if (status === 401) {
    return mode === 'remote'
      ? 'AI 앱 연결이 끊겼거나 만료됐습니다. 사용자가 투두리와 다시 연결해야 합니다(이 세션에서는 해결 불가).'
      : `PAT가 없거나 만료됐거나 폐기됐습니다. 마이페이지에서 토큰을 다시 발급해 TOODOORI_PAT에 넣으세요. API 주소가 맞는지도 확인하세요(현재 ${origin}).`;
  }
  if (code === 'INSUFFICIENT_SCOPE') {
    return mode === 'remote'
      ? '읽기만 허용된 연결입니다. 바꾸려면 사용자가 투두리와 다시 연결하면서 쓰기를 허용해야 합니다(이 세션에서는 해결 불가).'
      : '토큰에 이 작업의 스코프가 없습니다. 읽기 전용 토큰으로 쓰기를 시도했을 가능성이 큽니다. 필요한 스코프를 포함해 토큰을 다시 발급하세요(이 세션에서는 해결 불가).';
  }
  if (code === 'UPGRADE_REQUIRED') {
    return '계정 자격에 없는 기능입니다(첨부·자동화·내보내기·통계는 자격 기능). 사용자에게 알리고 다른 방법을 찾으세요.';
  }
  if (status === 403) {
    return '내 소유가 아닌 리소스이거나 접근 권한이 없습니다. id를 다른 프로젝트의 것과 섞지 않았는지 확인하세요.';
  }
  if (status === 404) {
    return '경로나 id가 맞는지 확인하세요. 인코딩 id는 종류마다 값이 겹칠 수 있으니(프로젝트 1과 하위 프로젝트 1이 같은 문자열), 해당 목록 도구가 준 값을 그대로 쓰세요.';
  }
  if (status === 409 && code === 'IDEMPOTENCY_IN_PROGRESS') {
    return '같은 요청이 처리 중입니다. 잠시 뒤 결과를 조회해 확인하세요 - 다시 만들지 마세요.';
  }
  if (status === 429) {
    return '요청이 몰렸습니다. 잠시 뒤 다시 시도하세요(클라이언트가 이미 몇 번 재시도한 뒤입니다).';
  }
  if (status >= 500) {
    return '투두리 서버 쪽 문제로 보입니다. 잠시 뒤 한 번만 다시 시도하고, 그래도 실패하면 사용자에게 알려 투두리에 문의하게 하세요. 바꾸는 요청이었다면 다시 보내기 전에 조회 도구로 반영됐는지 먼저 확인하세요.';
  }
  return undefined;
}

/**
 * 서버가 준 오류 문구를 고른다.
 *
 * 운영 서버는 500의 내부 사정을 숨기려고 "Internal Server Error" 한 줄만 준다. 이 문구만으로는
 * LLM도 사용자도 무엇이 실패했는지 모른다. 이때는 어떤 요청이 실패했는지를 적어 준다.
 */
function errorMessage(status: number, serverMessage: string | undefined, method: string, path: string): string {
  if (status >= 500 && (!serverMessage || serverMessage === 'Internal Server Error')) {
    return `투두리 서버 오류로 요청을 끝내지 못했습니다(HTTP ${status}, ${method} ${path}).`;
  }
  return serverMessage || `HTTP ${status} (${method} ${path})`;
}

/**
 * 경로가 API 경로 모양인지 마지막으로 확인한다.
 *
 * 도구는 apiPath로 경로를 만들어 값마다 검사한다. 그래도 새 도구가 그 길을 거치지 않고
 * 값을 그대로 붙이면 `?`나 `#`이 뒤 경로를 잘라 내고, `..`이 위 경로로 올라가 다른 API를
 * 부를 수 있다. 보내기 전에 한 번 더 막는다. 칸이 점으로 시작할 수 없게 해 `.`과 `..`을 막고,
 * `%`를 받지 않아 `%2e%2e`(URL 해석기는 이것도 `..`으로 본다)도 막는다.
 */
const SAFE_PATH = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/;

function assertSafePath(path: string): void {
  if (!SAFE_PATH.test(path)) {
    throw new ToodooriApiError(
      400,
      'INVALID_PATH',
      `API 경로 모양이 아니라 보내지 않았습니다: ${JSON.stringify(path.slice(0, 80))}`,
      '도구 인자의 id에 /, ?, #, 공백 같은 글자가 섞이지 않았는지 확인하세요. 목록이나 조회 도구가 돌려준 값을 그대로 쓰세요.',
    );
  }
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** 멱등성 키를 직접 지정한다. 미지정 시 변경 요청은 인자에서 자동 생성 */
  idempotencyKey?: string;
  /** 자동 멱등성 키를 끈다(같은 요청을 일부러 여러 번 보내야 할 때) */
  noIdempotency?: boolean;
}

/** 변경 메서드, 서버 멱등성 미들웨어가 다루는 범위와 같다 */
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * 같은 요청을 두 번 보내도 한 번만 반영되도록, 인자에서 멱등성 키를 만든다.
 *
 * 예전에는 호출마다 randomUUID를 새로 만들어 붙였다. 키가 매번 달라지니 재시도든
 * LLM의 중복 호출이든 서버가 다른 요청으로 보고 두 번 실행했다 - 멱등성 키를
 * 보내면서 멱등하지 않았다.
 *
 * 지금은 (메서드 + 경로 + 본문 + 시간 버킷)의 해시를 쓴다. 시간 버킷을 넣는 이유는
 * "일부러 같은 걸 또 만들고 싶은" 경우를 막지 않기 위해서다. 2분 안의 같은 요청은
 * 한 번으로 합쳐지고, 그 뒤의 같은 요청은 새 작업으로 만들어진다.
 */
const IDEMPOTENCY_BUCKET_MS = 120_000;

export function computeIdempotencyKey(method: string, path: string, body: unknown, now = Date.now()): string {
  const bucket = Math.floor(now / IDEMPOTENCY_BUCKET_MS);
  const payload = `${method} ${path} ${stableStringify(body)} ${bucket}`;
  return createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

/** 키 순서가 달라도 같은 해시가 나오도록 정렬해 직렬화한다. */
function stableStringify(value: unknown): string {
  if (value === undefined) return '';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? '';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/** 오류 안내를 고르는 기준. local은 환경변수를, remote는 연결 상태를 안내한다 */
export type ClientMode = 'local' | 'remote';

export interface UploadFile {
  bytes: Uint8Array;
  filename: string;
  mimeType?: string;
}

export interface RawResponse {
  contentType: string | null;
  bytes: Uint8Array;
}

/**
 * 도구가 쓰는 API 호출.
 *
 * stdio와 원격 /mcp가 같은 도구 등록부를 쓰도록 도구는 이 인터페이스만 본다.
 * 둘 다 ToodooriClient를 쓰고, 원격은 fetch를 주입해 같은 프로세스의 API를 부른다.
 */
export interface ToodooriApiClient {
  get<T = unknown>(path: string, query?: RequestOptions['query']): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  delete<T = unknown>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'body'>): Promise<T>;
  postFile<T = unknown>(path: string, file: UploadFile): Promise<T>;
  downloadRaw(path: string, opts?: { method?: string; body?: unknown }): Promise<RawResponse>;
}

export interface ClientOptions {
  /** `/api/v1` 까지 포함한 최종 베이스 URL */
  apiBase: string;
  /** 원본 베이스(로그/표시용) */
  origin: string;
  /** 요청 하나의 제한 시간 (ms) */
  timeoutMs: number;
  /** 일시 오류(네트워크·429·5xx) 재시도 횟수 */
  maxRetries: number;
  /** PAT. 없으면 Authorization 헤더를 붙이지 않는다(원격은 주입한 fetch가 인증을 맡는다) */
  pat?: string;
  /** 요청을 보낼 함수. 기본은 전역 fetch */
  fetch?: typeof fetch;
  /** 기본 local */
  mode?: ClientMode;
}

/**
 * `/api/v1`를 호출하는 얇은 HTTP 클라이언트. PAT가 있으면 모든 요청에 Bearer로 붙인다(D1: 서버 가드 경유).
 */
export class ToodooriClient implements ToodooriApiClient {
  constructor(readonly cfg: ClientOptions) {}

  private get mode(): ClientMode {
    return this.cfg.mode ?? 'local';
  }

  private send(url: string, init: RequestInit): Promise<Response> {
    const doFetch = this.cfg.fetch ?? fetch;
    return doFetch(url, init);
  }

  private authHeaders(): Record<string, string> {
    return {
      ...(this.cfg.pat ? { Authorization: `Bearer ${this.cfg.pat}` } : {}),
      'User-Agent': USER_AGENT,
    };
  }

  /** 응답이 오지 않았을 때의 오류. local만 고칠 수 있는 환경변수를 안내한다 */
  private networkError(err: unknown, method: string, path: string): ToodooriApiError {
    const message = (err as Error).message;
    return this.mode === 'remote'
      ? new ToodooriApiError(
          0,
          'NETWORK_ERROR',
          `API 연결 실패(${method} ${path}): ${message}. 잠시 뒤 다시 시도하세요.`,
        )
      : new ToodooriApiError(
          0,
          'NETWORK_ERROR',
          `API 연결 실패(${this.cfg.origin}): ${message}. 서버가 떠 있는지(TOODOORI_API_BASE) 확인하세요.`,
        );
  }

  private buildUrl(path: string, query?: RequestOptions['query']): string {
    const url = new URL(this.cfg.apiBase + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  /**
   * 재시도해도 되는 실패인지.
   *
   * 응답 자체가 오지 않은 네트워크 오류, 그리고 429/5xx만 다시 시도한다.
   * 4xx는 다시 보내도 같은 답이 오므로 LLM이 code를 보고 고치는 편이 빠르다.
   */
  private isTransient(status: number): boolean {
    return status === 0 || status === 429 || status >= 500;
  }

  /** 지수 백오프 + 지터. 같은 순간에 몰린 재시도가 다시 겹치지 않도록 흔든다. */
  private backoffMs(attempt: number): number {
    return Math.round(250 * 2 ** attempt * (1 + Math.random() * 0.3));
  }

  async request<T = unknown>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    assertSafePath(path);
    const headers: Record<string, string> = { ...this.authHeaders(), Accept: 'application/json' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    const idempotencyKey =
      opts.idempotencyKey ??
      (MUTATING.has(method) && !opts.noIdempotency ? computeIdempotencyKey(method, path, opts.body) : undefined);
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;

    // 조회는 언제든 다시 보내도 되고, 변경은 멱등성 키가 있을 때만 안전하다.
    const retryable = method === 'GET' || Boolean(idempotencyKey);
    const maxAttempts = retryable ? this.cfg.maxRetries + 1 : 1;

    let lastError: ToodooriApiError | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let res: Response;
      try {
        res = await this.send(this.buildUrl(path, opts.query), {
          method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          // 서버가 응답하지 않으면 도구 호출이 영영 끝나지 않는다. 시간을 끊는다.
          signal: AbortSignal.timeout(this.cfg.timeoutMs),
        });
      } catch (err) {
        const timedOut = (err as Error).name === 'TimeoutError' || (err as Error).name === 'AbortError';
        lastError = timedOut
          ? new ToodooriApiError(
              0,
              'TIMEOUT',
              this.mode === 'remote'
                ? `요청이 ${this.cfg.timeoutMs}ms 안에 끝나지 않았습니다(${method} ${path}). 잠시 뒤 다시 시도하세요.`
                : `요청이 ${this.cfg.timeoutMs}ms 안에 끝나지 않았습니다(${method} ${path}). 서버 상태를 확인하거나 TOODOORI_TIMEOUT_MS를 늘리세요.`,
            )
          : this.networkError(err, method, path);
        if (attempt < maxAttempts - 1) {
          await delay(this.backoffMs(attempt));
          continue;
        }
        throw lastError;
      }

      if (!res.ok && this.isTransient(res.status) && attempt < maxAttempts - 1) {
        await delay(this.backoffMs(attempt));
        continue;
      }
      return this.parse<T>(res, method, path);
    }

    throw lastError ?? new ToodooriApiError(0, 'NETWORK_ERROR', `요청에 실패했습니다(${method} ${path}).`);
  }

  /** 응답 본문을 파싱한다. 에러면 엔벨로프(C2)를 보존해 던지고, 성공이면 { success, data }의 data를 언랩한다. */
  private async parse<T>(res: Response, method: string, path: string): Promise<T> {
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }

    if (!res.ok) {
      const body = (json ?? {}) as { error?: string; code?: string };
      throw new ToodooriApiError(
        res.status,
        body.code,
        errorMessage(res.status, body.error, method, path),
        hintFor(res.status, body.code, this.cfg.origin, this.mode),
      );
    }

    // 성공 엔벨로프 { success, data } 면 data를, 아니면 본문 전체를 반환
    const body = json as { success?: boolean; data?: T } | undefined;
    const data = body && typeof body === 'object' && 'data' in body ? (body.data as T) : (body as T);

    // 서버가 멱등성 키로 이전 응답을 재생했다면 알려준다.
    // LLM이 "안 만들어졌나?" 하고 한 번 더 시도하는 흐름을 끊기 위해서다.
    if (res.headers.get('idempotent-replayed') === 'true' && data && typeof data === 'object') {
      return { ...(data as Record<string, unknown>), _replayed: true } as T;
    }
    return data;
  }

  get<T = unknown>(path: string, query?: RequestOptions['query']) {
    return this.request<T>('GET', path, { query });
  }
  post<T = unknown>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) {
    return this.request<T>('POST', path, { ...opts, body });
  }
  put<T = unknown>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) {
    return this.request<T>('PUT', path, { ...opts, body });
  }
  patch<T = unknown>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) {
    return this.request<T>('PATCH', path, { ...opts, body });
  }
  delete<T = unknown>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) {
    return this.request<T>('DELETE', path, { ...opts, body });
  }

  /**
   * 파일을 multipart/form-data로 업로드한다(첨부 업로드 등).
   * base64 인코딩 없이 raw 바이트를 그대로 전송한다, 서버 multipart 엔드포인트는 `file` 필드를 기대한다.
   */
  async postFile<T = unknown>(path: string, file: UploadFile): Promise<T> {
    assertSafePath(path);
    const form = new FormData();
    // Buffer/readFile은 Uint8Array<ArrayBufferLike>라 Blob<ArrayBuffer> 제약과 어긋난다 → ArrayBuffer 기반 뷰로 정규화.
    const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mimeType || 'application/octet-stream' });
    form.append('file', blob, file.filename);

    let res: Response;
    try {
      // Content-Type(boundary 포함)은 fetch가 FormData로부터 자동 설정한다, 수동 지정 금지.
      res = await this.send(this.buildUrl(path), {
        method: 'POST',
        headers: { ...this.authHeaders(), Accept: 'application/json' },
        body: form,
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw this.networkError(err, 'POST', path);
    }
    return this.parse<T>(res, 'POST', path);
  }

  /**
   * 바이너리/파일 응답을 그대로 받는다(JSON 엔벨로프가 아님).
   * 첨부 다운로드, 회고 markdown 내보내기, 작업 내보내기(POST + body)에 사용.
   */
  async downloadRaw(path: string, opts: { method?: string; body?: unknown } = {}): Promise<RawResponse> {
    assertSafePath(path);
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = this.authHeaders();
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await this.send(this.buildUrl(path), {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw this.networkError(err, method, path);
    }
    if (!res.ok) {
      const text = await res.text();
      let body: { error?: string; code?: string } = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        /* non-JSON error body */
      }
      // JSON 엔벨로프 경로와 같은 안내를 붙인다(내보내기, 첨부 읽기도 다음 행동을 알 수 있게).
      throw new ToodooriApiError(
        res.status,
        body.code,
        errorMessage(res.status, body.error, method, path),
        hintFor(res.status, body.code, this.cfg.origin, this.mode),
      );
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { contentType: res.headers.get('content-type'), bytes };
  }
}
