#!/usr/bin/env node
/**
 * Galactic Brain MCP Server — v15 (modular refonte).
 *
 * Foundation entry point. Families are registered explicitly below;
 * each lives in src/tools/<family>.ts and renders through src/render.
 *
 * NOTE: during the Phase-0 migration this bootstrap registers only the
 * families already ported. The legacy monolith (dist/index.js in git
 * history) remains the runtime until every family lands and parity is
 * verified — see REFONTE-AUDIT.md §6.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { VAULT_PATH, EXPORT_PATH, VERSION } from './core/config.js';
import { toolNames } from './registry.js';
import { registerReadTools } from './tools/read.js';
import { registerRepoTools } from './tools/repo.js';
import { registerNoteTools } from './tools/notes.js';
import { registerImprovementTools } from './tools/improvements.js';
import { registerAnalysisTools } from './tools/analysis.js';
import { registerBrainTools } from './tools/brain.js';
import { registerPlanningTools } from './tools/planning.js';
import { registerSyncTools } from './tools/sync.js';
import { registerMetaTools } from './tools/meta.js';

const server = new McpServer(
  { name: 'galactic-brain', version: VERSION },
  { capabilities: { tools: {} } },
);

// ── Families ─────────────────────────────────────────────────
registerReadTools(server);
registerRepoTools(server);
registerNoteTools(server);
registerImprovementTools(server);
registerAnalysisTools(server);
registerBrainTools(server);
registerPlanningTools(server);
registerSyncTools(server);
registerMetaTools(server); // includes vault_hygiene (hygiene family merged)

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`🌌 Galactic Brain MCP v${VERSION} connected (${toolNames().length} tools)`);
  console.error(`   Vault: ${VAULT_PATH}`);
  console.error(`   Export: ${EXPORT_PATH}`);
}

main().catch(e => {
  console.error('Fatal:', e);
  process.exit(1);
});
