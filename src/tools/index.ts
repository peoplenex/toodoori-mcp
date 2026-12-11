import { hasFeature, type AccountCapabilities } from '../capabilities.js';
import type { ToolContext } from './context.js';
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
import { registerMomentTools } from './moments.js';

/** 도구군 이름. stdio는 TOODOORI_TOOLSETS로 골라 켤 수 있다 */
export const TOOLSETS = [
  'core',
  'retrospectives',
  'workspace',
  'attachments',
  'statistics',
  'automations',
  'exports',
  'moments',
] as const;
export type Toolset = (typeof TOOLSETS)[number];

/**
 * 도구를 등록한다.
 *
 * 전부 켜면 50개가 넘고 스키마만으로 문맥을 꽤 차지한다. 두 가지로 줄인다.
 * 1. 계정 자격에 없는 기능은 등록하지 않는다(어차피 403이고, 있는 줄 알고 시도하게 된다).
 * 2. 사용자가 TOODOORI_TOOLSETS로 필요한 것만 고를 수 있다.
 */
export function registerTools(ctx: ToolContext, caps: AccountCapabilities, requested: string[] = []): Toolset[] {
  const wanted = new Set<string>(requested.length ? requested : TOOLSETS);
  const enabled: Toolset[] = [];

  const use = (name: Toolset, available: boolean, register: () => void): void => {
    if (!wanted.has(name) || !available) return;
    register();
    enabled.push(name);
  };

  use('core', true, () => {
    registerProjectTools(ctx);
    registerTaskTools(ctx);
    registerLabelTools(ctx);
    registerSubProjectTools(ctx);
  });
  use('retrospectives', true, () => registerRetrospectiveTools(ctx));
  use('workspace', true, () => registerWorkspaceTools(ctx));
  use('attachments', hasFeature(caps, 'attachment'), () => registerAttachmentTools(ctx));
  // 통계는 daily-history 계열이 자격 없이도 열려 있어 자격으로 막지 않는다
  use('statistics', true, () => registerStatisticsTools(ctx));
  use('automations', hasFeature(caps, 'automation'), () => registerAutomationTools(ctx));
  use('exports', hasFeature(caps, 'export'), () => registerExportTools(ctx));
  // 지금은 자격 기능이 아니다. 권한(moments:*)이 없는 연결은 서버가 403으로 막고 도구가 다시 연결하는 법을 알린다.
  // 원격 /mcp는 연결에 '지금' 권한이 없으면 toolsets에서 'moments'를 빼서 도구를 숨길 수 있다.
  use('moments', true, () => registerMomentTools(ctx));

  return enabled;
}
