import { z } from 'zod';
import * as path from 'path';
import { defineTool } from '../registry.js';
import { readNote, readJson, writeJson } from '../core/vault.js';
import { PREFS_PATH } from '../core/config.js';
import { tokenize } from '../core/markdown.js';
import { readEvents } from '../core/events.js';
import { cachedSatellites } from '../core/satellites.js';
import { cachedImprovements } from '../core/improvements.js';
import * as R from '../render/index.js';
const CLAUDE_BASE = 'GalacticBrain/_claude';
export const registerMetaTools = (server) => {
    // ── pref ────────────────────────────────────────────────────
    defineTool(server, 'pref', {
        title: 'Préférences utilisateur persistantes',
        description: 'get/set/list. Sans args = liste. Adapte le comportement du brain (langue, verbosité…).',
        inputSchema: { key: z.string().optional(), value: z.string().optional() },
    }, async (args) => {
        const prefs = await readJson(PREFS_PATH, {});
        if (args.key && args.value !== undefined) {
            prefs[args.key] = args.value;
            await writeJson(PREFS_PATH, prefs);
            return R.ok(`✓ ${args.key} = ${args.value}`);
        }
        if (args.key)
            return R.ok(prefs[args.key] !== undefined ? String(prefs[args.key]) : '∅');
        const keys = Object.keys(prefs);
        if (keys.length === 0)
            return R.ok('∅ aucune préférence');
        return R.ok(R.bullets(keys.map(k => `${k}: ${prefs[k]}`)));
    });
    // ── brain_stats : passive telemetry (reoriented) ────────────
    // The old learning metrics (learned routes, consolidation) were dead.
    // This now reports the real signal we keep: event volume by type.
    defineTool(server, 'brain_stats', {
        title: '📊 Télémétrie du brain',
        description: 'Volume d\'events loggés et répartition par type sur la fenêtre. Diagnostic d\'usage.',
        inputSchema: { since_days: z.number().int().min(1).max(180).optional() },
    }, async (args) => {
        const days = args.since_days ?? 30;
        const events = await readEvents({ since_days: days });
        if (events.length === 0)
            return R.ok(`Aucun event sur ${days} jours.`);
        const byType = {};
        for (const e of events)
            byType[e.type] = (byType[e.type] || 0) + 1;
        const top = Object.entries(byType).sort((a, b) => b[1] - a[1]);
        const maxN = top[0]?.[1] ?? 1;
        const lines = top.map(([t, n]) => `\`${t}\` ${R.bar(n, maxN, 10)} ${n}`);
        return R.ok(R.blocks(R.h1(`Télémétrie (${days}j)`, '📊'), R.kpis([{ value: events.length, label: 'events' }, { value: top.length, label: 'types' }]), R.blocks(R.h2('Par type'), lines.join('\n'))));
    });
    // ── vault_hygiene : duplicates + consolidation + links ──────
    defineTool(server, 'vault_hygiene', {
        title: '🧹 Hygiène du vault',
        description: 'check=duplicates (doublons probables) · consolidation (lourds/anciens/slim-ables) · links {path} (satellites liés) · all (défaut).',
        inputSchema: {
            check: z.enum(['duplicates', 'consolidation', 'links', 'all']).optional(),
            path: z.string().optional().describe('check=links: chemin du satellite source'),
            limit: z.number().int().min(1).max(20).optional(),
        },
    }, async (args) => {
        const check = args.check ?? 'all';
        const out = [R.h1('Hygiène du vault', '🧹')];
        if (check === 'links') {
            if (!args.path)
                return R.fail('check=links requiert `path`.');
            const source = await readNote(args.path);
            if (!source)
                return R.fail(`Source ${args.path} introuvable.`);
            const sourceTokens = new Set(tokenize(source).filter(t => t.length > 3));
            const sats = await cachedSatellites();
            const scored = sats.filter(s => s.path !== args.path).map(s => {
                const tokens = new Set(tokenize(s.body).filter(t => t.length > 3));
                let shared = 0;
                for (const t of tokens)
                    if (sourceTokens.has(t))
                        shared++;
                return { path: s.path, repo: s.repo, kind: s.fm.kind, score: shared / Math.max(1, Math.sqrt(tokens.size * sourceTokens.size)) };
            }).filter(x => x.score > 0.05).sort((a, b) => b.score - a.score).slice(0, args.limit ?? 5);
            if (scored.length === 0)
                return R.ok('Aucun lien sémantique significatif.');
            return R.ok(R.blocks(R.h2(`Satellites liés à ${path.basename(args.path)}`, '🔗'), R.bullets(scored.map(s => `**${s.repo}** · _${s.kind ?? 'note'}_ · sim ${s.score.toFixed(2)} · \`${s.path}\``))));
        }
        const sats = await cachedSatellites();
        const now = Date.now();
        if (check === 'duplicates' || check === 'all') {
            const groups = new Map();
            for (const s of sats) {
                const date = (s.fm.created ?? '').slice(0, 10);
                const key = `${s.repo}|${date}|${s.fm.kind ?? 'note'}`;
                if (!groups.has(key))
                    groups.set(key, []);
                groups.get(key).push(s.path);
            }
            const dupes = [...groups.entries()].filter(([, v]) => v.length > 1);
            if (dupes.length) {
                out.push(R.h2(`Doublons probables (${dupes.length})`, '👯'));
                for (const [key, files] of dupes) {
                    const [repo, date, kind] = key.split('|');
                    out.push(`**${repo} · ${date} · ${kind}** (${files.length})\n${files.map(f => '  - ' + f).join('\n')}`);
                }
            }
        }
        if (check === 'consolidation' || check === 'all') {
            const heavy = sats.filter(s => s.size > 15000).sort((a, b) => b.size - a.size)
                .map(s => `**${s.repo}** · ${path.basename(s.path)} · ${(s.size / 1024).toFixed(1)} KB`);
            const stale = sats.filter(s => (now - s.mtime) > 30 * 86400000 && s.fm.kind !== 'reflection' && s.fm.kind !== 'index')
                .sort((a, b) => a.mtime - b.mtime).slice(0, 10)
                .map(s => `**${s.repo}** · ${path.basename(s.path)} · ${Math.floor((now - s.mtime) / 86400000)}j`);
            const allImp = await cachedImprovements();
            const byRepo = {};
            for (const i of allImp) {
                byRepo[i.repo] ??= { open: 0, done: 0 };
                if (i.done)
                    byRepo[i.repo].done++;
                else
                    byRepo[i.repo].open++;
            }
            const slimmable = Object.entries(byRepo).filter(([, c]) => c.done > c.open && c.done >= 5).map(([r, c]) => `**${r}** · ${c.done} ✅ vs ${c.open} ⏸️`);
            if (heavy.length)
                out.push(R.blocks(R.h2('Satellites lourds (>15KB)', '🐘'), R.bullets(heavy)));
            if (stale.length)
                out.push(R.blocks(R.h2('Anciens (>30j, non-reflection)', '🕸️'), R.bullets(stale)));
            if (slimmable.length)
                out.push(R.blocks(R.h2('Backlogs slim-ables', '✂️'), R.bullets(slimmable)));
        }
        if (out.length === 1)
            return R.ok('✓ Vault propre — rien à signaler.');
        return R.ok(R.blocks(...out, R.meta('Agir : update_satellite (slim) · delete_satellite (purge)')));
    });
};
