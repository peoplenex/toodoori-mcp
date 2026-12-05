import { z } from 'zod';
import { defineTool } from './define.js';
import type { ToolContext } from './context.js';
import { clean, run } from '../result.js';
import { markdownEnvelope, shapeContent } from '../content.js';
import { contentModeParam } from '../schema.js';
import { resolveUpload, uploadInputSchema } from '../upload.js';
import { apiPath } from '../path.js';

const retrospectiveId = z.number().int().min(1).describe('회고 id(raw 정수). list_retrospectives 응답의 id.');
const globalTaskIds = z
  .array(z.number().int())
  .max(100)
  .describe('연결할 작업의 전역 id(tasks.id). search/get_task 응답의 id, taskNumber가 아니다.');

/**
 * 회고 도구 (계정 단위 1급 개체).
 *
 * 회고는 프로젝트가 아니라 사람의 것이라, 전 프로젝트의 작업을 가로질러 연결한다.
 * 작업 단위 회고 필드는 서버에서 폐기됐고 이 API가 그 자리를 대신한다.
 */
export function registerRetrospectiveTools(ctx: ToolContext): void {
  const { api } = ctx;
  defineTool(
    ctx,
    'list_retrospectives',
    {
      description:
        '내 회고 목록(최신순, 커서 페이지네이션). keyword는 제목·본문·태그 부분 검색, tag는 해당 태그만. 다음 장은 응답 nextCursor를 cursor로 넘긴다.',
      inputSchema: {
        keyword: z.string().optional().describe('제목·본문·태그 부분 검색'),
        tag: z.string().optional().describe('이 태그가 달린 회고만'),
        cursor: z.string().optional().describe('이전 응답의 nextCursor'),
        limit: z.number().int().min(1).max(50).optional().describe('기본 20'),
        contentMode: contentModeParam,
      },
    },
    async ({ contentMode, limit, ...query }) =>
      run(async () =>
        shapeContent(
          await api.get('/retrospectives', clean({ ...query, limit: limit ?? 20 })),
          contentMode ?? 'preview',
        ),
      ),
  );

  defineTool(
    ctx,
    'get_retrospective',
    {
      description: '회고 상세. includeTasks=true면 연결된 작업의 현재 상태까지 함께 반환.',
      inputSchema: {
        retrospectiveId,
        includeTasks: z.boolean().optional(),
        contentMode: contentModeParam,
      },
    },
    async ({ retrospectiveId, includeTasks, contentMode }) =>
      run(async () =>
        shapeContent(
          await api.get(apiPath`/retrospectives/${retrospectiveId}`, clean({ includeTasks })),
          contentMode ?? 'full',
        ),
      ),
  );

  defineTool(
    ctx,
    'create_retrospective',
    {
      description:
        '회고 작성. content(markdown)만 있어도 성립하고 제목은 선택. tags는 자유 태그, taskIds로 전 프로젝트의 작업을 연결한다(작업이 지워져도 회고는 남는다).',
      inputSchema: {
        content: z.string().min(1).describe('본문(markdown)'),
        title: z.string().max(200).optional(),
        tags: z.array(z.string().max(50)).max(30).optional().describe('자유 태그'),
        taskIds: globalTaskIds.optional(),
      },
    },
    async ({ content, title, tags, taskIds }) =>
      run(async () =>
        shapeContent(
          await api.post('/retrospectives', clean({ content: markdownEnvelope(content), title, tags, taskIds })),
          'full',
        ),
      ),
  );

  defineTool(
    ctx,
    'update_retrospective',
    {
      description:
        '회고 수정. content/title/tags 교체, addTaskIds·removeTaskIds로 작업 연결 증분 변경, removeAttachmentIds로 첨부 삭제.',
      inputSchema: {
        retrospectiveId,
        content: z.string().min(1).optional().describe('본문(markdown) 전체 교체'),
        title: z.string().max(200).nullable().optional(),
        tags: z.array(z.string().max(50)).max(30).optional().describe('전체 교체'),
        addTaskIds: globalTaskIds.optional(),
        removeTaskIds: globalTaskIds.optional(),
        removeAttachmentIds: z.array(z.number().int()).max(20).optional(),
      },
    },
    async ({ retrospectiveId, content, ...rest }) =>
      run(async () =>
        shapeContent(
          await api.patch(
            apiPath`/retrospectives/${retrospectiveId}`,
            clean({ ...rest, content: content === undefined ? undefined : markdownEnvelope(content) }),
          ),
          'full',
        ),
      ),
  );

  defineTool(
    ctx,
    'delete_retrospective',
    {
      description: '회고 소프트 삭제. 사용자 확인 후 호출 권장.',
      inputSchema: { retrospectiveId },
    },
    async ({ retrospectiveId }) => run(() => api.delete(apiPath`/retrospectives/${retrospectiveId}`)),
  );

  defineTool(
    ctx,
    'export_retrospective',
    {
      description: '회고 한 건을 markdown 문서로 내보낸다(frontmatter + 본문 + 연결 작업). 결과는 문서 텍스트 그대로.',
      inputSchema: { retrospectiveId },
    },
    async ({ retrospectiveId }) =>
      run(async () => {
        const { bytes } = await api.downloadRaw(apiPath`/retrospectives/${retrospectiveId}/export`);
        return Buffer.from(bytes).toString('utf8');
      }),
  );

  defineTool(
    ctx,
    'attach_file_to_retrospective',
    {
      description:
        ctx.mode === 'local'
          ? '회고에 파일을 첨부한다. 업로드(POST /uploads)와 연결(PATCH)을 한 번에 처리한다. content(텍스트 내용) 또는 filePath(로컬 경로) 중 하나. ※ attachment 자격 필요(없으면 403).'
          : '회고에 텍스트 파일을 첨부한다. 업로드(POST /uploads)와 연결(PATCH)을 한 번에 처리한다. content에 텍스트 내용, originalName에 파일명을 넣는다. ※ attachment 자격 필요(없으면 403).',
      inputSchema: uploadInputSchema(
        ctx.mode,
        {
          retrospectiveId,
          content: z.string().min(1).optional().describe('파일로 저장할 텍스트/markdown 내용'),
          filePath: z
            .string()
            .min(1)
            .optional()
            .describe('업로드할 로컬 파일 경로(~ 확장 지원). 자격 증명 경로는 거부된다'),
          originalName: z.string().min(1).optional().describe('파일명(확장자 포함). content 사용 시 필수'),
          mimeType: z.string().optional(),
        },
        {
          content: z.string().min(1).describe('파일로 저장할 텍스트/markdown 내용'),
          originalName: z.string().min(1).describe('파일명(확장자 포함, 예: note.md)'),
        },
      ),
    },
    async ({ retrospectiveId, content, filePath, originalName, mimeType }) =>
      run(async () => {
        const file = await resolveUpload(
          { content, filePath, originalName },
          { uploadRoots: ctx.uploadRoots, allowFilePath: ctx.mode === 'local' },
        );
        const uploaded = await api.postFile<{
          storageKey: string;
          originalName: string;
          fileSize?: number;
          mimeType?: string;
        }>('/uploads', { bytes: file.bytes, filename: file.filename, mimeType });
        const linked = await api.patch(apiPath`/retrospectives/${retrospectiveId}`, {
          addAttachments: [
            {
              storageKey: uploaded.storageKey,
              originalName: uploaded.originalName ?? file.filename,
              fileSize: uploaded.fileSize,
              mimeType: uploaded.mimeType,
            },
          ],
        });
        return shapeContent(linked, 'preview');
      }),
  );

  defineTool(
    ctx,
    'get_retrospective_attachment_url',
    {
      description: '회고 첨부의 다운로드용 presigned URL 발급. attachmentId는 get_retrospective의 attachments[].id.',
      inputSchema: {
        retrospectiveId,
        attachmentId: z.number().int().min(1),
        expiresIn: z.number().int().min(60).max(86400).optional().describe('만료 초(기본 3600)'),
      },
    },
    async ({ retrospectiveId, attachmentId, expiresIn }) =>
      run(() =>
        api.get(apiPath`/retrospectives/${retrospectiveId}/attachments/${attachmentId}/url`, clean({ expiresIn })),
      ),
  );
}
