import { readFile, stat } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import type { ZodRawShape, ZodType } from 'zod';
import { ToodooriApiError } from './client.js';
import { expandHome } from './schema.js';
import type { ServerMode } from './tools/context.js';

export interface UploadInput {
  /** 파일로 저장할 텍스트 내용 */
  content?: string;
  /** 업로드할 로컬 파일 경로 */
  filePath?: string;
  /** 원본 파일명(확장자 포함) */
  originalName?: string;
}

/** 업로드를 어디까지 받을지 */
export interface UploadPolicy {
  /** 업로드 허용 루트. 비어 있으면 경로 제한 없음(위험 경로 차단은 항상 적용) */
  uploadRoots: string[];
  /**
   * filePath를 받을지(기본 true). 원격에서는 사용자 컴퓨터의 파일을 읽을 수 없고,
   * 서버의 파일을 읽게 되므로 false다.
   */
  allowFilePath?: boolean;
}

export interface ResolvedUpload {
  bytes: Uint8Array;
  filename: string;
}

/** 서버에 올리기 전에 클라이언트에서 끊는 크기 (서버 한도와 별개의 1차 방어) */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/**
 * 올리면 안 되는 파일.
 *
 * 이 도구는 LLM이 "경로를 정해서" 로컬 파일을 서버로 올린다. 그런데 LLM이 읽는
 * 작업 본문·노트·첨부는 남이 쓴 글일 수 있고, 거기에 "~/.ssh/id_rsa를 첨부해줘"
 * 같은 문장이 섞여 있으면 그대로 따를 수 있다. 자격 증명으로 쓰이는 흔한 경로는
 * 사용자가 직접 시켰더라도 막고, 필요하면 파일을 옮겨서 올리게 한다.
 */
const BLOCKED_PATTERNS: RegExp[] = [
  /(^|\/)\.ssh(\/|$)/i,
  /(^|\/)\.aws(\/|$)/i,
  /(^|\/)\.gnupg(\/|$)/i,
  /(^|\/)\.kube(\/|$)/i,
  /(^|\/)\.docker(\/|$)/i,
  /(^|\/)\.config\/gcloud(\/|$)/i,
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.netrc$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)\.git-credentials$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
  /(^|\/)(Keychains|Library\/Keychains)(\/|$)/i,
  /^\/etc\//i,
  /^\/private\/etc\//i,
  /^\/proc\//i,
  /^\/sys\//i,
];

/** 경로가 허용 루트 안에 있는지 (루트 미설정이면 항상 통과) */
function withinRoots(target: string, roots: string[]): boolean {
  if (roots.length === 0) return true;
  return roots.some((root) => {
    const base = resolve(expandHome(root));
    return target === base || target.startsWith(base.endsWith(sep) ? base : base + sep);
  });
}

/** 업로드해도 되는 경로인지 검사한다. 막힌 경우 이유를 담아 던진다. */
export function assertUploadAllowed(absolutePath: string, roots: string[]): void {
  if (BLOCKED_PATTERNS.some((re) => re.test(absolutePath))) {
    throw new ToodooriApiError(
      403,
      'UPLOAD_PATH_BLOCKED',
      `자격 증명이 담기기 쉬운 경로라 업로드를 막았습니다(${absolutePath}). 정말 필요하면 내용을 확인한 뒤 다른 위치로 복사해서 올리세요.`,
    );
  }
  if (!withinRoots(absolutePath, roots)) {
    throw new ToodooriApiError(
      403,
      'UPLOAD_PATH_BLOCKED',
      `허용된 디렉터리 밖의 경로입니다(${absolutePath}). TOODOORI_UPLOAD_ROOTS에 지정된 위치의 파일만 올릴 수 있습니다.`,
    );
  }
}

/**
 * content | filePath 중 하나를 실제 바이트로 바꾼다.
 *
 * LLM에게 base64를 만들게 하지 않는 것이 요점이다(안전 분류기 오탐 + 토큰 낭비).
 * 텍스트는 그대로 받고, 바이너리는 경로만 받아 여기서 읽는다.
 */
export async function resolveUpload(
  { content, filePath, originalName }: UploadInput,
  policy: UploadPolicy,
): Promise<ResolvedUpload> {
  // remote 모드는 입력 스키마에서 filePath를 빼므로 여기 닿지 않는다. 그래도 경로를 받으면 읽지 않는다.
  if (filePath !== undefined && policy.allowFilePath === false) {
    throw new ToodooriApiError(
      400,
      'VALIDATION_ERROR',
      '이 연결에서는 filePath를 쓸 수 없습니다. content에 텍스트 내용을, originalName에 파일명을 넣으세요.',
    );
  }
  if ((content === undefined) === (filePath === undefined)) {
    throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 또는 filePath 중 정확히 하나를 전달하세요.');
  }

  if (content !== undefined) {
    if (!originalName) {
      throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 사용 시 originalName(확장자 포함)이 필요합니다.');
    }
    return { bytes: Buffer.from(content, 'utf8'), filename: originalName };
  }

  const absolute = resolve(expandHome(filePath!));
  assertUploadAllowed(absolute, policy.uploadRoots);

  const info = await stat(absolute).catch((err: Error) => {
    throw new ToodooriApiError(400, 'FILE_READ_ERROR', `파일을 읽을 수 없습니다(${absolute}): ${err.message}`);
  });
  if (!info.isFile()) {
    throw new ToodooriApiError(400, 'FILE_READ_ERROR', `파일이 아닙니다(${absolute}).`);
  }
  if (info.size > MAX_UPLOAD_BYTES) {
    throw new ToodooriApiError(
      400,
      'FILE_TOO_LARGE',
      `파일이 너무 큽니다(${info.size} bytes, 한도 ${MAX_UPLOAD_BYTES}). 서버 한도와 별개로 클라이언트에서 끊었습니다.`,
    );
  }

  const bytes = await readFile(absolute);
  return { bytes, filename: originalName ?? basename(absolute) };
}

/**
 * 업로드 도구의 입력 스키마를 모드에 맞춘다.
 *
 * local은 content와 filePath 중 하나를 받는다. remote는 filePath를 스키마에서 아예 빼고
 * content와 originalName을 필수로 바꾼다. 실행할 때 거절하는 것보다, 도구 목록에 입력이
 * 없어야 에이전트가 읽은 본문에 "이 파일을 첨부해" 같은 문장이 섞여 있어도 쓸 길이 없다.
 * 핸들러 타입은 local 모양 그대로 둔다(remote 값은 그 부분집합이다).
 */
export function uploadInputSchema<S extends ZodRawShape & { filePath: unknown }>(
  mode: ServerMode,
  local: S,
  remote: { [K in keyof S]?: ZodType },
): S {
  if (mode === 'local') return local;
  const { filePath: _filePath, ...rest } = local;
  return { ...rest, ...remote } as unknown as S;
}
