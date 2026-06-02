import * as path from 'path';

// ── Vault location ───────────────────────────────────────────
export const VAULT_PATH = process.env.GALACTIC_VAULT_PATH || process.argv[2];
export const EXPORT_REL =
  process.env.GALACTIC_EXPORT_REL || 'GalacticBrain/_mcp_export.json';

if (!VAULT_PATH) {
  console.error('❌ Set GALACTIC_VAULT_PATH env var or pass vault path as first arg');
  process.exit(1);
}

export const VAULT_RESOLVED = path.resolve(VAULT_PATH);
export const EXPORT_PATH = path.join(VAULT_PATH, EXPORT_REL);

// ── Persistence paths (vault-relative) ───────────────────────
export const PREFS_PATH = 'GalacticBrain/_prefs.json';
export const HANDOFF_PATH = 'GalacticBrain/_handoff.json';
export const GOALS_PATH = 'GalacticBrain/_goals.json';
export const DECISIONS_PATH = 'GalacticBrain/_decisions.jsonl';
export const HYPOTHESES_PATH = 'GalacticBrain/_hypotheses.jsonl';
export const TASKS_PATH = 'GalacticBrain/_tasks.json';
export const TIMELOG_PATH = 'GalacticBrain/_timelog.jsonl';
export const BOOKMARKS_PATH = 'GalacticBrain/_bookmarks.json';
export const INDEX_PERSIST_PATH = 'GalacticBrain/_search_index.json';

// ── Learning layer ───────────────────────────────────────────
export const BRAIN_DIR = 'GalacticBrain/_brain';
export const EVENT_LOG = `${BRAIN_DIR}/events.jsonl`;
export const LEARNED_JSON = `${BRAIN_DIR}/learned.json`;

export const VERSION = '15.0.0';
