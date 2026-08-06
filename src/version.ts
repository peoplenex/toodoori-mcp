import { createRequire } from 'node:module';

/**
 * 패키지 버전. MCP initialize 응답의 serverInfo.version으로 나가고, User-Agent에도 쓴다.
 *
 * 하드코딩하면 릴리스마다 어긋난다(실제로 package.json이 0.2.1일 때 0.1.0을 보고했다).
 * src/와 dist/ 어느 쪽에서 실행해도 상위 디렉터리의 package.json을 가리킨다.
 */
function readVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const pkg = require('../package.json') as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const VERSION = readVersion();
export const USER_AGENT = `toodoori-mcp/${VERSION} (+https://github.com/peoplenex/toodoori-mcp)`;
