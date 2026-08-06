import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ToodooriApiError, type ToodooriClient } from '../client.js';
import { run } from '../result.js';
import { expandHome, projectId, taskNumber, TEXT_MIME } from '../schema.js';

/** 작업 첨부 도구 (attachment 자격 필요) */
export function registerAttachmentTools(server: McpServer, api: ToodooriClient): void {
  server.registerTool(
    'upload_task_attachment',
    {
      description:
        '작업에 파일 첨부. content(텍스트/markdown 내용을 직접) 또는 filePath(로컬 파일 경로) 중 정확히 하나로 전달한다 — base64 인코딩 불필요. 서버가 위험 확장자를 막고 MIME을 감지하며, 크기 한도는 계정 자격(max_attachment_file_size, 기본 10MB)이 정한다. ※ 첨부는 자격 기능이라 attachment 자격이 없는 계정은 403 UPGRADE_REQUIRED.',
      inputSchema: {
        projectId,
        taskNumber,
        content: z
          .string()
          .min(1)
          .optional()
          .describe('파일로 저장할 텍스트/markdown 내용을 그대로 전달. filePath와 둘 중 하나만.'),
        filePath: z
          .string()
          .min(1)
          .optional()
          .describe('업로드할 로컬 파일 경로(바이너리 포함, ~ 확장 지원). content와 둘 중 하나만.'),
        originalName: z
          .string()
          .min(1)
          .optional()
          .describe('원본 파일명(확장자 포함). content 사용 시 필수, filePath 사용 시 생략하면 경로의 파일명을 사용.'),
        mimeType: z.string().optional().describe('클라이언트 MIME(선택, 서버가 magic-byte/확장자로 우선 감지).'),
      },
    },
    async ({ projectId, taskNumber, content, filePath, originalName, mimeType }) =>
      run(async () => {
        // content | filePath 중 정확히 하나 (XOR)
        if ((content === undefined) === (filePath === undefined)) {
          throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 또는 filePath 중 정확히 하나를 전달하세요.');
        }

        let bytes: Uint8Array;
        let name: string | undefined = originalName;

        if (content !== undefined) {
          if (!name) {
            throw new ToodooriApiError(400, 'VALIDATION_ERROR', 'content 사용 시 originalName(확장자 포함)이 필요합니다.');
          }
          bytes = Buffer.from(content, 'utf8');
        } else {
          const resolved = expandHome(filePath!);
          try {
            bytes = await readFile(resolved);
          } catch (err) {
            throw new ToodooriApiError(400, 'FILE_READ_ERROR', `파일을 읽을 수 없습니다(${resolved}): ${(err as Error).message}`);
          }
          name = name ?? basename(resolved);
        }

        return api.postFile(`/projects/${projectId}/tasks/${taskNumber}/attachments`, { bytes, filename: name!, mimeType });
      }),
  );

  server.registerTool(
    'read_attachment',
    {
      description:
        '작업 첨부 읽기. text/* 등 텍스트 파일은 내용을 그대로 반환(LLM이 읽음), 바이너리는 다운로드 URL을 반환. attachmentId는 get_task 응답의 attachments[].id — attachment 자격이 없으면 get_task 응답에 attachments 자체가 없고 이 도구도 403.',
      inputSchema: {
        projectId,
        taskNumber,
        attachmentId: z.number().int().describe('raw 첨부 id (get_task의 attachments[].id)'),
        maxChars: z.number().int().optional().describe('텍스트 최대 반환 길이(기본 200000)'),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projectId, taskNumber, attachmentId, maxChars }) =>
      run(async () => {
        const base = `/projects/${projectId}/tasks/${taskNumber}/attachments`;
        const list = await api.get<unknown>(base);
        const arr = Array.isArray(list)
          ? (list as Array<{ id: number; originalName?: string; mimeType?: string; fileSize?: number }>)
          : [];
        const meta = arr.find((a) => a.id === attachmentId);
        if (!meta) {
          throw new ToodooriApiError(404, 'ATTACHMENT_NOT_FOUND', `첨부 ${attachmentId}를 찾을 수 없습니다.`);
        }
        const mime = meta.mimeType || 'application/octet-stream';
        if (TEXT_MIME.test(mime)) {
          const { bytes } = await api.downloadRaw(`${base}/${attachmentId}/download`);
          const limit = maxChars ?? 200000;
          const full = Buffer.from(bytes).toString('utf8');
          return {
            id: attachmentId,
            originalName: meta.originalName,
            mimeType: mime,
            fileSize: meta.fileSize,
            truncated: full.length > limit,
            text: full.slice(0, limit),
          };
        }
        const download = await api.get(`${base}/${attachmentId}/url`);
        return {
          id: attachmentId,
          originalName: meta.originalName,
          mimeType: mime,
          fileSize: meta.fileSize,
          note: '바이너리 파일 — 텍스트 미반환. download URL로 받으세요.',
          download,
        };
      }),
  );
}
