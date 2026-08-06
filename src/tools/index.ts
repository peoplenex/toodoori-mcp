import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
import { hasFeature, type AccountCapabilities } from '../capabilities.js';
import { ProjectResolver } from '../lookup.js';
import { setProjectResolver } from './define.js';
import { registerProjectTools } from './projects.js';
import { registerTaskTools } from './tasks.js';
import { registerLabelTools } from './labels.js';
import { registerSubProjectTools } from './sub-projects.js';
import { registerAttachmentTools } from './attachments.js';
import { registerRetrospectiveTools } from './retrospectives.js';
import { registerWorkspaceTools } from './workspace.js';
import { registerStatisticsTools } from './statistics.js';
import { registerAutomationTools } from './automations.js';
import { registerExportTools } from './exports.js';

/** 도구군 이름. TOODOORI_TOOLSETS로 골라 켤 수 있다 */
export const TOOLSETS = [
  'core',
  'retrospectives',
  'workspace',
  'attachments',
  'statistics',
  'automations',
  'exports',
] as const;
export type Toolset = (typeof TOOLSETS)[number];

/**
 * 도구를 등록한다.
 *
 * 전부 켜면 50개가 넘고 스키마만으로 문맥을 꽤 차지한다. 두 가지로 줄인다.
 * 1. 계정 자격에 없는 기능은 등록하지 않는다(어차피 403이고, 있는 줄 알고 시도하게 된다).
 * 2. 사용자가 TOODOORI_TOOLSETS로 필요한 것만 고를 수 있다.
 */
export function registerTools(
  server: McpServer,
  api: ToodooriClient,
  caps: AccountCapabilities,
  requested: string[] = [],
): Toolset[] {
  // 프로젝트는 사용자당 하나다. projectId를 생략한 호출을 등록 지점에서 채운다.
  setProjectResolver(new ProjectResolver(api));

  const wanted = new Set<string>(requested.length ? requested : TOOLSETS);
  const enabled: Toolset[] = [];

  const use = (name: Toolset, available: boolean, register: () => void): void => {
    if (!wanted.has(name) || !available) return;
    register();
    enabled.push(name);
  };

  use('core', true, () => {
    registerProjectTools(server, api);
    registerTaskTools(server, api);
    registerLabelTools(server, api);
    registerSubProjectTools(server, api);
  });
  use('retrospectives', true, () => registerRetrospectiveTools(server, api));
  use('workspace', true, () => registerWorkspaceTools(server, api));
  use('attachments', hasFeature(caps, 'attachment'), () => registerAttachmentTools(server, api));
  // 통계는 daily-history 계열이 자격 없이도 열려 있어 자격으로 막지 않는다
  use('statistics', true, () => registerStatisticsTools(server, api));
  use('automations', hasFeature(caps, 'automation'), () => registerAutomationTools(server, api));
  use('exports', hasFeature(caps, 'export'), () => registerExportTools(server, api));

  return enabled;
}
