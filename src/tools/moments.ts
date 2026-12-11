import { z } from 'zod';
import { defineTool } from './define.js';
import type { ToolContext } from './context.js';
import { clean, fail, ok, type ToolResult } from '../result.js';
import { computeIdempotencyKey, ToodooriApiError, type ClientMode, type ToodooriApiClient } from '../client.js';

/**
 * '지금'(moment) 도구 (toodoori #1059).
 *
 * '지금'은 사용자가 한 번 눌러 남기는 짧은 기록이다. 서버에는 글, 체력, 기분, 남긴 시각이 있지만
 * 이 도구는 글과 남긴 시각만 다룬다. 방침과 AI 앱 동의 화면이 "보고 새로 남길 수 있다"고 알리고,
 * 체력과 기분은 연결한 AI 앱에 내보내지 않는다고 약속하기 때문이다.
 * - 원격 /mcp(AI 앱 연결)는 서버가 이미 체력, 기분, 글 없는 기록을 빼고 준다.
 * - PAT로 붙는 로컬에서는 서버가 체력과 기분을 보내므로, 여기서 버려 두 방식의 결과를 같게 한다.
 * 고치기, 지우기, 되살리기 도구는 두지 않는다. 늘리려면 방침과 동의 화면 문구가 먼저 바뀌어야 한다.
 */

/** 서버가 주는 기록 모양 중 이 도구가 읽는 부분 */
interface ServerMoment {
  id?: number;
  deleted?: boolean;
  body?: string | null;
  recordedAt?: string;
}

/** 도구가 돌려주는 기록. 글과 남긴 시각만 싣는다 */
export interface MomentView {
  id: number;
  text: string;
  recordedAt: string;
}

/**
 * 서버 기록에서 글과 남긴 시각만 남긴다.
 *
 * 지운 기록과 글 없는 기록(체력이나 기분만 남긴 기록)은 null이다. 글 없는 기록은 남긴 시각만으로도
 * 체력과 기분을 남기는 습관이 드러나므로, 서버가 AI 앱 연결에 하듯 로컬에서도 뺀다.
 * 체력, 기분, 작성 주체(createdBy, updatedBy)는 싣지 않는다.
 */
export function toMomentView(moment: ServerMoment | null | undefined): MomentView | null {
  if (!moment || moment.deleted === true) return null;
  if (typeof moment.body !== 'string' || moment.body.length === 0) return null;
  if (typeof moment.id !== 'number' || typeof moment.recordedAt !== 'string') return null;
  return { id: moment.id, text: moment.body, recordedAt: moment.recordedAt };
}

/** 이 연결에 '지금' 권한이 아예 없을 때의 안내 */
function noMomentsHint(mode: ClientMode): string {
  return mode === 'remote'
    ? [
        "이 연결에는 '지금' 권한이 없습니다. 사용자가 AI 앱에서 toodoori 연결을 끊고 다시 연결하면서 동의 화면에서 '지금 포함'을 골라야 쓸 수 있습니다.",
        "This connection doesn't have access to Moments. To use Moments, the user needs to disconnect toodoori in the AI app, connect again, and choose Include Moments on the consent screen.",
      ].join('\n')
    : [
        "이 토큰에는 '지금' 권한(moments:read, moments:write)이 없습니다. 마이페이지에서 '지금' 권한을 포함해 토큰을 다시 발급하고 TOODOORI_PAT에 넣어야 쓸 수 있습니다(이 세션에서는 해결 불가).",
        "This token doesn't have access to Moments (moments:read, moments:write). Issue a new token that includes Moments and set it as TOODOORI_PAT.",
      ].join('\n');
}

/** '지금'을 읽을 수는 있지만 남길 수는 없을 때의 안내 */
function readOnlyMomentsHint(mode: ClientMode): string {
  return mode === 'remote'
    ? [
        "읽기만 허용한 연결이라 남길 수 없습니다. 남기려면 사용자가 AI 앱에서 toodoori 연결을 끊고 다시 연결하면서 쓰기를 허용하고 '지금 포함'을 골라야 합니다(이 세션에서는 해결 불가).",
        "This connection only allows reading, so it can't leave Moments. To leave Moments, the user needs to disconnect toodoori in the AI app, connect again with write access, and choose Include Moments on the consent screen.",
      ].join('\n')
    : [
        '읽기만 허용한 토큰이라 남길 수 없습니다. moments:write를 포함해 토큰을 다시 발급하고 TOODOORI_PAT에 넣어야 남길 수 있습니다(이 세션에서는 해결 불가).',
        "This token only allows reading Moments, so it can't leave one. Issue a new token that includes moments:write and set it as TOODOORI_PAT.",
      ].join('\n');
}

const isScopeError = (e: unknown): e is ToodooriApiError =>
  e instanceof ToodooriApiError && e.code === 'INSUFFICIENT_SCOPE';

/**
 * 권한(스코프) 부족 403에 '지금'에 맞는 안내를 붙인다. 그 밖의 오류는 그대로 둔다.
 *
 * 서버는 어느 스코프가 빠졌는지만 알려 주고, 연결이 '지금'을 읽을 수 있는지는 알려 주지 않는다.
 * 남기기가 막혔을 때는 목록을 한 번 불러 본다. 읽히면 읽기만 허용한 연결이고, 읽기도 막히면
 * '지금' 권한이 아예 없는 연결이다. 확인이 다른 이유로 실패하면 원래 오류를 그대로 돌려준다.
 */
async function withMomentsHint(
  e: unknown,
  mode: ClientMode,
  writing: boolean,
  api: ToodooriApiClient,
): Promise<ToolResult> {
  if (!isScopeError(e)) return fail(e);
  if (!writing) return fail(new ToodooriApiError(e.status, e.code, e.message, noMomentsHint(mode)));
  try {
    await api.get('/moments', { limit: 1 });
    return fail(new ToodooriApiError(e.status, e.code, e.message, readOnlyMomentsHint(mode)));
  } catch (probe) {
    if (isScopeError(probe)) return fail(new ToodooriApiError(e.status, e.code, e.message, noMomentsHint(mode)));
    return fail(e);
  }
}

/** 오프셋이 붙은 ISO 8601 시각. 형식은 서버가 검사한다 */
const offsetDateTime = (what: string) =>
  z
    .string()
    .min(1)
    .max(40)
    .describe(`${what} ISO 8601 with an offset, e.g. 2026-12-11T09:30:00+09:00 or 2026-12-11T00:30:00Z.`);

export function registerMomentTools(ctx: ToolContext): void {
  const { api, mode } = ctx;

  defineTool(
    ctx,
    'list_moments',
    {
      description:
        "List the user's Moments (short timestamped notes) in a date range. Returns each entry's text and the time it was left. Energy and mood are not available through this connection. For more, pass nextCursor back as cursor with the same from, to and order.",
      inputSchema: {
        from: offsetDateTime('Start of the range (inclusive).').optional(),
        to: offsetDateTime('End of the range (exclusive).').optional(),
        order: z.enum(['asc', 'desc']).optional().describe('By the time left. Default desc (newest first).'),
        limit: z.number().int().min(1).max(100).optional().describe('Default 50.'),
        cursor: z.string().min(1).max(500).optional().describe('nextCursor from the previous response.'),
      },
    },
    async (query) => {
      try {
        const page = await api.get<{ items?: ServerMoment[]; nextCursor?: string | null }>('/moments', clean(query));
        const items = (page?.items ?? []).map(toMomentView).filter((m): m is MomentView => m !== null);
        return ok({ items, nextCursor: page?.nextCursor ?? null });
      } catch (e) {
        return withMomentsHint(e, mode, false, api);
      }
    },
  );

  defineTool(
    ctx,
    'create_moment',
    {
      description:
        "Leave a new Moment with text for the user. Energy and mood can't be set through this connection. The time defaults to now.",
      inputSchema: {
        body: z
          .string()
          .min(1)
          .max(20_000)
          .describe('The text to leave. Plain text, line breaks allowed, up to 10,000 characters.'),
        recordedAt: offsetDateTime('When it was left, if not now.').optional(),
      },
    },
    async ({ body, recordedAt }) => {
      const payload = clean({ body, recordedAt });
      // clientKey는 같은 계정에서 한 번만 만들어지게 하는 키다. 다른 쓰기 도구의 멱등성 키와 같은 규칙으로
      // 인자에서 만들어, 2분 안에 같은 내용을 다시 부르면 처음 기록을 돌려받는다(created false).
      // 서버는 이 경로의 Idempotency-Key 헤더를 쓰지 않으므로 보내지 않는다.
      const clientKey = computeIdempotencyKey('POST', '/moments', payload);
      try {
        const result = await api.post<{ moment?: ServerMoment; created?: boolean }>(
          '/moments',
          { clientKey, ...payload },
          { noIdempotency: true },
        );
        const moment = toMomentView(result?.moment);
        if (!moment) {
          // 같은 내용을 방금 남겼다가 사용자가 지운 경우다. 지운 기록은 넘기지 않는다
          return ok({
            created: false,
            moment: null,
            note: '같은 내용이 방금 남겨졌다가 지워져, 새로 남기지 않았습니다. 다시 남기려면 2분 뒤에 부르세요.',
          });
        }
        return ok({ created: result?.created === true, moment });
      } catch (e) {
        return withMomentsHint(e, mode, true, api);
      }
    },
  );
}
