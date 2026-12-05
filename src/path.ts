import { ToodooriApiError } from './client.js';

/**
 * 경로 한 칸에 들어갈 수 있는 값.
 *
 * 인코딩 id(영문 대소문자와 숫자), 정수, 날짜(YYYY-MM-DD)만 들어간다. 이 밖의 글자는
 * 경로를 바꿀 수 있다. projectId에 `UkLWZg/tasks/bulk-archive?`를 넣으면 내보내기 요청이
 * 보관 요청이 됐다. `/`는 경로를 늘리고, `?`와 `#`은 뒤의 경로를 잘라 내고, `.`과 `..`은
 * URL 정규화에서 위 경로로 올라간다. 그래서 허용할 글자를 좁게 정해 두고 그 밖은 막는다.
 */
const SEGMENT = /^[A-Za-z0-9-]{1,64}$/;

/** 오류 문구에 되돌려 줄 값. 길면 자른다 */
function shown(value: unknown): string {
  const text = typeof value === 'string' ? value : String(value);
  return JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}...` : text);
}

/**
 * 경로에 넣을 값을 검사하고 퍼센트 인코딩한다. 형식이 틀리면 API를 부르기 전에 던진다.
 *
 * projectId는 스키마상 생략할 수 있어 타입에 undefined가 남는다. 실제로는 등록 지점(defineTool)이
 * 채운 뒤 들어오고, 비어 있으면 여기서 막는다(예전에는 "undefined"라는 글자가 경로에 들어갔다).
 */
export function pathSegment(value: string | number | null | undefined): string {
  const text = typeof value === 'number' && Number.isInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !SEGMENT.test(text)) {
    throw new ToodooriApiError(
      400,
      'INVALID_ID',
      `id 형식이 아닌 값 ${shown(value)}이 경로에 들어가려 했습니다. id는 영문자와 숫자(날짜는 YYYY-MM-DD)로만 이루어집니다.`,
      '목록이나 조회 도구가 돌려준 id 값을 그대로 넣으세요. /, ?, #, 공백 같은 글자를 덧붙이지 마세요.',
    );
  }
  return encodeURIComponent(text);
}

/**
 * API 경로를 만든다. 끼워 넣는 값은 모두 pathSegment를 거친다.
 *
 * @example apiPath`/projects/${projectId}/tasks/${taskNumber}`
 */
export function apiPath(strings: TemplateStringsArray, ...values: Array<string | number | null | undefined>): string {
  let out = strings[0];
  values.forEach((value, i) => {
    out += pathSegment(value) + strings[i + 1];
  });
  return out;
}
