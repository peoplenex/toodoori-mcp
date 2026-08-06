import { createRequire } from 'node:module';

/**
 * 패키지 버전. MCP initialize 응답의 serverInfo.version으로 나가고, User-Agent에도 쓴다.
 *
 * 하드코딩하면 릴리스마다 어긋난다(실제로 package.json이 0.2.1일 때 0.1.0을 보고했다).
 * src/와 dist/ 어느 쪽에서 실행해도 상위 디렉터리의 package.json을 가리킨다.
 */
function readPackage(): { version: string; name: string } {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require('../package.json') as { version?: string; name?: string };
    return { version: pkg.version ?? '0.0.0', name: pkg.name ?? '@peoplenexteam/toodoori-mcp' };
  } catch {
    return { version: '0.0.0', name: '@peoplenexteam/toodoori-mcp' };
  }
}

const pkg = readPackage();

export const VERSION = pkg.version;
/** npm 패키지 이름. 업데이트 확인에 쓴다 */
export const PACKAGE_NAME = pkg.name;
export const USER_AGENT = `toodoori-mcp/${VERSION} (+https://github.com/peoplenex/toodoori-mcp)`;
