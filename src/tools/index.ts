import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToodooriClient } from '../client.js';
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

/** 모든 도구를 등록한다. */
export function registerTools(server: McpServer, api: ToodooriClient): void {
  registerProjectTools(server, api);
  registerTaskTools(server, api);
  registerLabelTools(server, api);
  registerSubProjectTools(server, api);
  registerAttachmentTools(server, api);
  registerRetrospectiveTools(server, api);
  registerWorkspaceTools(server, api);
  registerStatisticsTools(server, api);
  registerAutomationTools(server, api);
  registerExportTools(server, api);
}
