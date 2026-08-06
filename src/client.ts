import { setTimeout as delay } from 'node:timers/promises';
import type { McpConfig } from './config.js';
import { USER_AGENT } from './version.js';

/**
 * toodoori API 에러 — 서버의 단일 에러 엔벨로프(C2) `{ success:false, error, code }`를 보존한다.
 * MCP 도구는 이 정보를 그대로 LLM에 전달해 `code`로 자가 교정하게 한다.
 */
export class ToodooriApiError extends Error {
  constructor(
    public status: number,
    public code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ToodooriApiError';
  }
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** 쓰기 작업 멱등성 키(C1) */
  idempotencyKey?: string;
}

/**
 * `/api/v1`를 호출하는 얇은 HTTP 클라이언트. 모든 요청에 PAT Bearer를 붙인다(D1: 서버 가드 경유).
 */
export class ToodooriClient {
  constructor(private readonly cfg: McpConfig) {}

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
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.cfg.pat}`,
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    // 조회는 언제든 다시 보내도 되고, 변경은 멱등성 키가 있을 때만 안전하다.
    const retryable = method === 'GET' || Boolean(opts.idempotencyKey);
    const maxAttempts = retryable ? this.cfg.maxRetries + 1 : 1;

    let lastError: ToodooriApiError | undefined;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let res: Response;
      try {
        res = await fetch(this.buildUrl(path, opts.query), {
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
              `요청이 ${this.cfg.timeoutMs}ms 안에 끝나지 않았습니다(${method} ${path}). 서버 상태를 확인하거나 TOODOORI_TIMEOUT_MS를 늘리세요.`,
            )
          : new ToodooriApiError(
              0,
              'NETWORK_ERROR',
              `API 연결 실패(${this.cfg.origin}): ${(err as Error).message}. 서버가 떠 있는지(TOODOORI_API_BASE) 확인하세요.`,
            );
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
      throw new ToodooriApiError(res.status, body.code, body.error || `HTTP ${res.status} (${method} ${path})`);
    }

    // 성공 엔벨로프 { success, data } 면 data를, 아니면 본문 전체를 반환
    const body = json as { success?: boolean; data?: T } | undefined;
    if (body && typeof body === 'object' && 'data' in body) return body.data as T;
    return body as T;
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
   * base64 인코딩 없이 raw 바이트를 그대로 전송한다 — 서버 multipart 엔드포인트는 `file` 필드를 기대한다.
   */
  async postFile<T = unknown>(
    path: string,
    file: { bytes: Uint8Array; filename: string; mimeType?: string },
  ): Promise<T> {
    const form = new FormData();
    // Buffer/readFile은 Uint8Array<ArrayBufferLike>라 Blob<ArrayBuffer> 제약과 어긋난다 → ArrayBuffer 기반 뷰로 정규화.
    const blob = new Blob([new Uint8Array(file.bytes)], { type: file.mimeType || 'application/octet-stream' });
    form.append('file', blob, file.filename);

    let res: Response;
    try {
      // Content-Type(boundary 포함)은 fetch가 FormData로부터 자동 설정한다 — 수동 지정 금지.
      res = await fetch(this.buildUrl(path), {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.pat}`, Accept: 'application/json', 'User-Agent': USER_AGENT },
        body: form,
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw new ToodooriApiError(
        0,
        'NETWORK_ERROR',
        `API 연결 실패(${this.cfg.origin}): ${(err as Error).message}. 서버가 떠 있는지(TOODOORI_API_BASE) 확인하세요.`,
      );
    }
    return this.parse<T>(res, 'POST', path);
  }

  /**
   * 바이너리/파일 응답을 그대로 받는다(JSON 엔벨로프가 아님).
   * 첨부 다운로드, 회고 markdown 내보내기, 작업 내보내기(POST + body)에 사용.
   */
  async downloadRaw(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<{ contentType: string | null; bytes: Uint8Array }> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.cfg.pat}`, 'User-Agent': USER_AGENT };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await fetch(this.buildUrl(path), {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(this.cfg.timeoutMs),
      });
    } catch (err) {
      throw new ToodooriApiError(0, 'NETWORK_ERROR', `API 연결 실패(${this.cfg.origin}): ${(err as Error).message}`);
    }
    if (!res.ok) {
      const text = await res.text();
      let body: { error?: string; code?: string } = {};
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        /* non-JSON error body */
      }
      throw new ToodooriApiError(
        res.status,
        body.code,
        body.error || `HTTP ${res.status} (${opts.method ?? 'GET'} ${path})`,
      );
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { contentType: res.headers.get('content-type'), bytes };
  }
}
