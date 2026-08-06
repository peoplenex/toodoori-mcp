import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { ToodooriApiError } from './client.js';
import { expandHome } from './schema.js';

export interface UploadInput {
  /** 파일로 저장할 텍스트 내용 */
  content?: string;
  /** 업로드할 로컬 파일 경로 */
  filePath?: string;
  /** 원본 파일명(확장자 포함) */
  originalName?: string;
}

export interface ResolvedUpload {
  bytes: Uint8Array;
  filename: string;
}

/**
 * content | filePath 중 하나를 실제 바이트로 바꾼다.
 *
 * LLM에게 base64를 만들게 하지 않는 것이 요점이다(안전 분류기 오탐 + 토큰 낭비).
 * 텍스트는 그대로 받고, 바이너리는 경로만 받아 여기서 읽는다.
 */
export async function resolveUpload({ content, filePath, originalName }: UploadInput): Promise<ResolvedUpload> {
  if ((content === undefined) === (filePath === undefined)) {
    throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 또는 filePath 중 정확히 하나를 전달하세요.');
  }

  if (content !== undefined) {
    if (!originalName) {
      throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 사용 시 originalName(확장자 포함)이 필요합니다.');
    }
    return { bytes: Buffer.from(content, 'utf8'), filename: originalName };
  }

  const resolved = expandHome(filePath!);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(resolved);
  } catch (err) {
    throw new ToodooriApiError(
      400,
      'FILE_READ_ERROR',
      `파일을 읽을 수 없습니다(${resolved}): ${(err as Error).message}`,
    );
  }
  return { bytes, filename: originalName ?? basename(resolved) };
}
