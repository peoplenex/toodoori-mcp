/**
 * 에디터 콘텐츠 봉투(B2) 변환.
 *
 * 쓰기: LLM은 평문/markdown을 봉투로 감싸 보낸다(서버가 plainText를 자동 추출).
 * 읽기: 서버는 TipTap JSON(AST)을 그대로 돌려준다. 그대로 LLM에 넘기면 본문 한 줄이
 *       중괄호 수십 개가 된다 - 실측에서 검색 응답의 39%가 content였다. 그래서
 *       읽기 경로에서는 markdown으로 평탄화하고, 목록에서는 앞부분만 남긴다.
 */

export interface EditorContentEnvelope {
  version: '1.0';
  editor: 'markdown';
  format: 'markdown';
  data: string;
}

/** markdown 문자열을 toodoori 에디터 콘텐츠 봉투로 감싼다. */
export function markdownEnvelope(markdown: string): EditorContentEnvelope {
  return { version: '1.0', editor: 'markdown', format: 'markdown', data: markdown };
}

/** 본문 처리 방식. preview=앞부분만, full=전문, none=키 제거 */
export type ContentMode = 'preview' | 'full' | 'none';

/** preview 모드에서 남길 기본 길이 */
export const PREVIEW_CHARS = 200;

type Json = Record<string, unknown>;

/**
 * 글 본문의 '지금' 참조 노드 (toodoori #1059 c3c).
 *   { "type": "momentReference", "attrs": { "momentId": 123, "recordedAt": "2026-12-09T14:20:00+09:00" } }
 * 서버 내보내기, 웹과 같은 한 줄로만 적는다. '지금'의 본문과 momentId는 싣지 않는다.
 * 문구는 서버 src/utils/moment-reference.ts의 ko 값과 같다(이 패키지는 사용자 언어를 모른다).
 */
export const MOMENT_REFERENCE_LABEL = "'지금' 기록";

/** YYYY-MM-DDTHH:mm[:ss[.fff]](Z|±HH:MM). 날짜와 시각 칸의 범위까지 본다 (서버와 같은 식) */
const RECORDED_AT_WALL_CLOCK =
  /^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * '지금' 참조의 한 줄. 예: "'지금' 기록: 2026-12-09 14:20"
 * 시각은 recordedAt의 벽시계 부분을 그대로 쓴다(시간대를 구하지 않는다). 형식이 맞지 않으면 이름만 적는다.
 */
export function momentReferenceLine(attrs: unknown): string {
  const recordedAt = attrs && typeof attrs === 'object' ? (attrs as Json).recordedAt : undefined;
  const match = typeof recordedAt === 'string' ? RECORDED_AT_WALL_CLOCK.exec(recordedAt) : null;
  return match ? `${MOMENT_REFERENCE_LABEL}: ${match[1]} ${match[2]}:${match[3]}` : MOMENT_REFERENCE_LABEL;
}

/** 에디터 봉투로 보이는 객체인지 (editor/format/data 조합) */
function isEnvelope(v: unknown): v is Json {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Json;
  return typeof o.editor === 'string' && typeof o.format === 'string' && 'data' in o;
}

/** TipTap/ProseMirror 마크를 markdown 기호로 감싼다. */
function applyMarks(text: string, marks: unknown): string {
  if (!Array.isArray(marks)) return text;
  let out = text;
  for (const mark of marks) {
    const type = (mark as Json)?.type;
    const attrs = ((mark as Json)?.attrs ?? {}) as Json;
    if (type === 'bold' || type === 'strong') out = `**${out}**`;
    else if (type === 'italic' || type === 'em') out = `*${out}*`;
    else if (type === 'strike') out = `~~${out}~~`;
    else if (type === 'code') out = `\`${out}\``;
    else if (type === 'link' && typeof attrs.href === 'string') out = `[${out}](${attrs.href})`;
  }
  return out;
}

/** 자식 노드를 이어 붙인다. */
function joinChildren(node: Json, sep: string, depth: number): string {
  const children = Array.isArray(node.content) ? (node.content as Json[]) : [];
  return children
    .map((c) => nodeToMarkdown(c, depth))
    .filter((s) => s !== '')
    .join(sep);
}

/** ProseMirror(TipTap) 노드 하나를 markdown으로 바꾼다. */
function nodeToMarkdown(node: Json, depth = 0): string {
  if (!node || typeof node !== 'object') return '';
  const type = node.type;
  const attrs = (node.attrs ?? {}) as Json;

  switch (type) {
    case 'text':
      return applyMarks(typeof node.text === 'string' ? node.text : '', node.marks);
    case 'hardBreak':
      return '\n';
    case 'horizontalRule':
      return '---';
    case 'image':
      return `![${(attrs.alt as string) ?? ''}](${(attrs.src as string) ?? ''})`;
    case 'paragraph':
      return joinChildren(node, '', depth);
    case 'heading': {
      const level = typeof attrs.level === 'number' ? attrs.level : 1;
      return `${'#'.repeat(Math.min(Math.max(level, 1), 6))} ${joinChildren(node, '', depth)}`;
    }
    case 'codeBlock': {
      const lang = typeof attrs.language === 'string' ? attrs.language : '';
      return `\`\`\`${lang}\n${joinChildren(node, '\n', depth)}\n\`\`\``;
    }
    case 'blockquote':
      return joinChildren(node, '\n', depth)
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    case 'bulletList':
    case 'orderedList': {
      const items = Array.isArray(node.content) ? (node.content as Json[]) : [];
      const start = typeof attrs.start === 'number' ? attrs.start : 1;
      return items
        .map((item, i) => {
          const marker = type === 'orderedList' ? `${start + i}.` : '-';
          const body = nodeToMarkdown(item, depth + 1);
          const [first, ...rest] = body.split('\n');
          // 첫 줄에 마커, 이어지는 줄(중첩 목록 포함)은 두 칸 들여쓴다.
          // 중첩 깊이는 이 들여쓰기가 겹쳐 쌓이면서 표현되므로 여기서 depth를 또 곱하지 않는다.
          return [`${marker} ${first}`, ...rest.map((l) => (l ? `  ${l}` : l))].join('\n');
        })
        .join('\n');
    }
    case 'taskList': {
      const items = Array.isArray(node.content) ? (node.content as Json[]) : [];
      return items
        .map((item) => {
          const checked = ((item.attrs ?? {}) as Json).checked === true;
          return `- [${checked ? 'x' : ' '}] ${nodeToMarkdown(item, depth + 1).trim()}`;
        })
        .join('\n');
    }
    case 'listItem':
    case 'taskItem':
      return joinChildren(node, '\n', depth);
    case 'table':
      return joinChildren(node, '\n', depth);
    case 'tableRow':
      return `| ${joinChildren(node, ' | ', depth)} |`;
    case 'tableCell':
    case 'tableHeader':
      return joinChildren(node, ' ', depth);
    case 'doc':
      return joinChildren(node, '\n\n', depth);
    case 'momentReference':
      return momentReferenceLine(attrs);
    default:
      // 모르는 노드는 자식 텍스트만 살린다 (본문을 통째로 잃지 않도록)
      return joinChildren(node, '\n', depth);
  }
}

/** HTML을 대략적인 평문으로 바꾼다(태그 제거 + 블록 경계 개행). */
function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 어떤 구조든 재귀로 훑어 글자를 모은다(모르는 에디터용 최후 수단).
 * 노드 속성(attrs)은 본문 글이 아니라 긁지 않는다('지금' 참조의 momentId, 시각 같은 값이 새지 않게).
 */
function collectText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(collectText).filter(Boolean).join('\n');
  if (value && typeof value === 'object') {
    const o = value as Json;
    if (o.type === 'momentReference') return momentReferenceLine(o.attrs);
    if (typeof o.text === 'string') return o.text;
    return Object.entries(o)
      .filter(([key]) => key !== 'attrs')
      .map(([, v]) => collectText(v))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

/** 에디터 봉투를 markdown 문자열로 바꾼다. 봉투가 아니면 null. */
export function envelopeToMarkdown(envelope: unknown): string | null {
  if (!isEnvelope(envelope)) return null;
  const { editor, format, data } = envelope as { editor: string; format: string; data: unknown };

  if (typeof data === 'string') {
    return format === 'html' ? htmlToText(data) : data.trim();
  }
  if (editor === 'tiptap' || format === 'json') {
    const md = nodeToMarkdown(data as Json)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (md) return md;
  }
  // plainText가 남아 있으면 그걸 쓰고, 아니면 텍스트만 긁는다
  const plain = (envelope as Json).plainText;
  return (typeof plain === 'string' ? plain : collectText(data)).trim();
}

/** 길이를 넘으면 잘라내고 안내를 붙인다. */
export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}...(생략 ${text.length - limit}자, 전문은 상세 조회 도구로)`;
}

/**
 * 응답을 재귀로 훑어 에디터 봉투를 markdown 문자열로 바꾼다.
 *
 * - full: 전문을 markdown으로
 * - preview: 앞 previewChars자만
 * - none: 해당 키 자체를 제거
 */
export function shapeContent<T>(value: T, mode: ContentMode, previewChars = PREVIEW_CHARS): T {
  return walk(value, mode, previewChars) as T;
}

function walk(value: unknown, mode: ContentMode, previewChars: number): unknown {
  if (Array.isArray(value)) return value.map((v) => walk(v, mode, previewChars));
  if (!value || typeof value !== 'object') return value;

  const out: Json = {};
  for (const [key, v] of Object.entries(value as Json)) {
    if (isEnvelope(v)) {
      if (mode === 'none') continue;
      const md = envelopeToMarkdown(v) ?? '';
      out[key] = mode === 'preview' ? truncate(md, previewChars) : md;
      continue;
    }
    out[key] = walk(v, mode, previewChars);
  }
  return out;
}
