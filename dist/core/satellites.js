import * as fs from 'fs/promises';
import { safeVaultPath, readNote } from './vault.js';
import { parseFrontmatter } from './markdown.js';
import { onMutation } from './cache.js';
const CLAUDE_BASE = 'GalacticBrain/_claude';
export async function listAllSatellites() {
    const out = [];
    try {
        const dirs = await fs.readdir(safeVaultPath(CLAUDE_BASE));
        for (const sub of dirs) {
            const subRel = `${CLAUDE_BASE}/${sub}`;
            const stat = await fs.stat(safeVaultPath(subRel)).catch(() => null);
            if (!stat?.isDirectory())
                continue;
            const files = (await fs.readdir(safeVaultPath(subRel)).catch(() => [])).filter(f => f.endsWith('.md'));
            for (const f of files) {
                const rel = `${subRel}/${f}`;
                const content = await readNote(rel);
                if (!content)
                    continue;
                const { fm, body } = parseFrontmatter(content);
                const fst = await fs.stat(safeVaultPath(rel));
                out.push({ repo: sub, path: rel, fm, body, size: fst.size, mtime: fst.mtimeMs });
            }
        }
    }
    catch { /* no _claude folder yet */ }
    return out;
}
// ── 15s TTL cache ────────────────────────────────────────────
let satCache = null;
const CACHE_TTL = 15000;
onMutation(() => { satCache = null; });
export async function cachedSatellites() {
    const now = Date.now();
    if (satCache && now - satCache.ts < CACHE_TTL)
        return satCache.data;
    const data = await listAllSatellites();
    satCache = { ts: now, data };
    return data;
}
