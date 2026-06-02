import * as fs from 'fs/promises';
import { safeVaultPath, readNote } from './vault.js';
import { onMutation } from './cache.js';
import type { Improvement } from './types.js';

// ── Scoring weights (shared by prioritization tools) ─────────
export const PRIORITY_WEIGHT: Record<string, number> = { critical: 100, high: 50, medium: 20, low: 5 };
export const CATEGORY_WEIGHT: Record<string, number> = {
  security: 1.5, bug: 1.4, perf: 1.2, architecture: 1.15,
  testing: 1.1, 'code-quality': 1.0, devops: 1.0,
  feature: 0.9, ux: 0.85, docs: 0.6,
};
export const EFFORT_HOURS: Record<string, number> = { '<1h': 0.5, '1-4h': 2.5, '1d': 8, '2-3d': 20, '1w': 40 };

const IMPROVEMENTS_FOLDER = 'GalacticBrain/_improvements';

export function parseImprovementRow(line: string): Omit<Improvement, 'repo'> | null {
  // | [ ] | priority | category | effort | title | rationale | date |
  const m = line.match(
    /^\|\s*\[(.)\]\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/,
  );
  if (!m) return null;
  return {
    done: m[1] === 'x',
    priority: m[2].trim(),
    category: m[3].trim(),
    effort: m[4].trim(),
    title: m[5].trim(),
    rationale: m[6].trim(),
    date: m[7].trim(),
  };
}

export async function listImprovementsFolder(): Promise<Improvement[]> {
  try {
    const files = (await fs.readdir(safeVaultPath(IMPROVEMENTS_FOLDER))).filter(f => f.endsWith('.md'));
    const all: Improvement[] = [];
    for (const f of files) {
      const content = await readNote(`${IMPROVEMENTS_FOLDER}/${f}`);
      if (!content) continue;
      const repoName = f.replace(/\.md$/, '');
      for (const line of content.split('\n')) {
        const row = parseImprovementRow(line);
        if (row) all.push({ ...row, repo: repoName });
      }
    }
    return all;
  } catch { return []; }
}

// ── 15s TTL cache ────────────────────────────────────────────
let impCache: { ts: number; data: Improvement[] } | null = null;
const CACHE_TTL = 15000;
onMutation(() => { impCache = null; });

export async function cachedImprovements(): Promise<Improvement[]> {
  const now = Date.now();
  if (impCache && now - impCache.ts < CACHE_TTL) return impCache.data;
  const data = await listImprovementsFolder();
  impCache = { ts: now, data };
  return data;
}
