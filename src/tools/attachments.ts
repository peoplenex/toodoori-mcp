import { z } from 'zod';
import { defineTool } from './define.js';
import { ToodooriApiError } from '../client.js';
import type { ToolContext } from './context.js';
import { run } from '../result.js';
import { projectId, taskNumber, TEXT_MIME } from '../schema.js';
import { resolveUpload, uploadInputSchema } from '../upload.js';
import { apiPath } from '../path.js';

/** 작업 첨부 도구 (attachment 자격 필요) */
export function registerAttachmentTools(ctx: ToolContext): void {
  const { api } = ctx;
  const local = ctx.mode === 'local';
  defineTool(
    ctx,
    'upload_task_attachment',
    {
      description: local
        ? '작업에 파일 첨부. content(텍스트/markdown 내용을 직접) 또는 filePath(로컬 파일 경로) 중 정확히 하나로 전달한다, base64 인코딩 불필요. 서버가 위험 확장자를 막고 MIME을 감지하며, 크기 한도는 계정 자격(max_attachment_file_size, 기본 10MB)이 정한다. ※ 첨부는 자격 기능이라 attachment 자격이 없는 계정은 403 UPGRADE_REQUIRED.'
        : '작업에 텍스트 파일 첨부. content에 텍스트/markdown 내용을, originalName에 확장자를 포함한 파일명을 넣는다, base64 인코딩 불필요. 서버가 위험 확장자를 막고 MIME을 감지하며, 크기 한도는 계정 자격(max_attachment_file_size, 기본 10MB)이 정한다. ※ 첨부는 자격 기능이라 attachment 자격이 없는 계정은 403 UPGRADE_REQUIRED.',
      inputSchema: uploadInputSchema(
        ctx.mode,
        {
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
            .describe(
              '업로드할 로컬 파일 경로(바이너리 포함, ~ 확장 지원). content와 둘 중 하나만. 자격 증명이 담기기 쉬운 경로(.ssh, .env, *.pem 등)는 거부된다.',
            ),
          originalName: z
            .string()
            .min(1)
            .optional()
            .describe(
              '원본 파일명(확장자 포함). content 사용 시 필수, filePath 사용 시 생략하면 경로의 파일명을 사용.',
            ),
          mimeType: z.string().optional().describe('클라이언트 MIME(선택, 서버가 magic-byte/확장자로 우선 감지).'),
        },
        {
          content: z.string().min(1).describe('파일로 저장할 텍스트/markdown 내용을 그대로 전달.'),
          originalName: z.string().min(1).describe('파일명(확장자 포함, 예: note.md).'),
        },
      ),
    },
    async ({ projectId, taskNumber, content, filePath, originalName, mimeType }) =>
      run(async () => {
        const file = await resolveUpload(
          { content, filePath, originalName },
          { uploadRoots: ctx.uploadRoots, allowFilePath: local },
        );
        return api.postFile(apiPath`/projects/${projectId}/tasks/${taskNumber}/attachments`, {
          bytes: file.bytes,
          filename: file.filename,
          mimeType,
        });
      }),
  );

  defineTool(
    ctx,
    'read_attachment',
    {
      description:
        '작업 첨부 읽기. text/* 등 텍스트 파일은 내용을 그대로 반환(LLM이 읽음), 바이너리는 다운로드 URL을 반환. attachmentId는 get_task 응답의 attachments[].id, attachment 자격이 없으면 get_task 응답에 attachments 자체가 없고 이 도구도 403.',
      inputSchema: {
        projectId,
        taskNumber,
        attachmentId: z.number().int().describe('raw 첨부 id (get_task의 attachments[].id)'),
        maxChars: z.number().int().min(500).max(200000).optional().describe('텍스트 최대 반환 길이(기본 20000)'),
      },
    },
    async ({ projectId, taskNumber, attachmentId, maxChars }) =>
      run(async () => {
        const base = apiPath`/projects/${projectId}/tasks/${taskNumber}/attachments`;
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
          const { bytes } = await api.downloadRaw(`${base}${apiPath`/${attachmentId}/download`}`);
          const limit = maxChars ?? 20000;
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
        const download = await api.get(`${base}${apiPath`/${attachmentId}/url`}`);
        return {
          id: attachmentId,
          originalName: meta.originalName,
          mimeType: mime,
          fileSize: meta.fileSize,
          note: '바이너리 파일, 텍스트 미반환. download URL로 받으세요.',
          download,
        };
      }),
  );
}
