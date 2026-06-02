import * as fs from 'fs/promises';
import { EXPORT_PATH } from './config.js';
import { safeVaultPath, readNote, loadData } from './vault.js';
import { splitNote, tokenize } from './markdown.js';
import { onMutation } from './cache.js';
let indexCache = null;
let indexDirty = false;
onMutation(() => { indexDirty = true; });
async function buildIndex() {
    const stat = await fs.stat(EXPORT_PATH);
    if (indexCache && !indexDirty && indexCache.mtime === stat.mtimeMs)
        return indexCache.index;
    const data = await loadData();
    const chunks = [];
    for (const repo of data.repos) {
        const note = await readNote(repo.note_path);
        if (!note)
            continue;
        for (const sec of splitNote(note)) {
            const text = sec.body.length > 600 ? sec.body.slice(0, 600) : sec.body;
            chunks.push({
                repo: repo.name, notePath: repo.note_path, section: sec.heading, text,
                keywords: tokenize(text + ' ' + repo.name + ' ' + (repo.description ?? '')),
            });
        }
    }
    // Index Claude satellite notes too.
    const claudeBase = 'GalacticBrain/_claude';
    try {
        const dirs = await fs.readdir(safeVaultPath(claudeBase)).catch(() => []);
        for (const sub of dirs) {
            const subRel = `${claudeBase}/${sub}`;
            const stat2 = await fs.stat(safeVaultPath(subRel)).catch(() => null);
            if (!stat2?.isDirectory())
                continue;
            const files = await fs.readdir(safeVaultPath(subRel)).catch(() => []);
            for (const f of files) {
                if (!f.endsWith('.md'))
                    continue;
                const rel = `${subRel}/${f}`;
                const note = await readNote(rel);
                if (!note)
                    continue;
                for (const sec of splitNote(note)) {
                    const text = sec.body.length > 600 ? sec.body.slice(0, 600) : sec.body;
                    chunks.push({
                        repo: sub, notePath: rel, section: `[satellite] ${sec.heading}`, text,
                        keywords: tokenize(text + ' ' + sub + ' ' + f),
                    });
                }
            }
        }
    }
    catch { /* no satellites yet */ }
    const index = { chunks };
    indexCache = { mtime: stat.mtimeMs, index };
    indexDirty = false;
    return index;
}
// ── Okapi BM25 ───────────────────────────────────────────────
// k1=1.5 saturation TF · b=0.75 normalisation longueur doc.
const BM25_K1 = 1.5;
const BM25_B = 0.75;
export async function smartSearch(query, limit = 5) {
    const index = await buildIndex();
    const queryTokens = tokenize(query);
    if (queryTokens.length === 0)
        return [];
    const N = index.chunks.length || 1;
    const df = {};
    let totalLen = 0;
    for (const c of index.chunks) {
        const seen = new Set(c.keywords);
        for (const k of seen)
            df[k] = (df[k] ?? 0) + 1;
        totalLen += c.keywords.length;
    }
    const avgdl = totalLen / N;
    const scored = index.chunks.map(c => {
        const dl = c.keywords.length;
        let score = 0;
        for (const q of queryTokens) {
            const tf = c.keywords.filter(k => k === q || k.startsWith(q) || q.startsWith(k)).length;
            if (tf === 0)
                continue;
            const n = df[q] ?? 1;
            const idf = Math.log((N - n + 0.5) / (n + 0.5) + 1);
            const bm25 = idf * (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * dl / avgdl));
            score += bm25;
        }
        if (queryTokens.length >= 2) {
            const lcText = c.text.toLowerCase();
            const phrase = queryTokens.join(' ');
            if (lcText.includes(phrase))
                score += 4;
            for (let i = 0; i < queryTokens.length - 1; i++) {
                if (lcText.includes(queryTokens[i] + ' ' + queryTokens[i + 1]))
                    score += 1.5;
            }
        }
        else {
            if (c.text.toLowerCase().includes(queryTokens[0]))
                score += 1.5;
        }
        return { c, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
    return scored.map(({ c, score }) => ({
        repo: c.repo, section: c.section,
        score: Math.round(score * 100) / 100,
        notePath: c.notePath,
        excerpt: c.text.length > 280 ? c.text.slice(0, 280) + '…' : c.text,
    }));
}
