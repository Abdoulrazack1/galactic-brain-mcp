import { z } from 'zod';
import * as fs from 'fs/promises';
import { defineTool } from '../registry.js';
import { loadData, readNote, safeVaultPath } from '../core/vault.js';
import { HYPOTHESES_PATH } from '../core/config.js';
import { tokenize } from '../core/markdown.js';
import { nowIso } from '../core/cache.js';
import { smartSearch } from '../core/search.js';
import { cachedImprovements, PRIORITY_WEIGHT, CATEGORY_WEIGHT, EFFORT_HOURS } from '../core/improvements.js';
import * as R from '../render/index.js';
export const registerAnalysisTools = (server) => {
    // ── what_if : simulate closing N improvements ───────────────
    defineTool(server, 'what_if', {
        title: 'Simulation : et si je closais N items ?',
        description: 'Delta backlog : temps cumulé, repos touchés, gain de health estimé. Aucune mutation.',
        inputSchema: {
            scenario: z.enum(['close_top_n', 'close_all_critical', 'close_repo']),
            n: z.number().int().min(1).max(50).optional(),
            repo: z.string().optional(),
        },
    }, async (args) => {
        const all = await cachedImprovements();
        let target = all.filter(i => !i.done);
        if (args.scenario === 'close_all_critical')
            target = target.filter(i => i.priority === 'critical');
        else if (args.scenario === 'close_repo') {
            if (!args.repo)
                return R.fail('repo requis.');
            target = target.filter(i => i.repo === args.repo);
        }
        else {
            target = target.map(i => ({ ...i, score: (PRIORITY_WEIGHT[i.priority] ?? 1) * (CATEGORY_WEIGHT[i.category] ?? 1) / (EFFORT_HOURS[i.effort] ?? 8) }))
                .sort((a, b) => b.score - a.score).slice(0, args.n ?? 5);
        }
        if (target.length === 0)
            return R.ok('∅ Rien à simuler.');
        const totalH = target.reduce((s, i) => s + (EFFORT_HOURS[i.effort] ?? 8), 0);
        const reposTouched = [...new Set(target.map(i => i.repo))];
        const byPrio = {};
        for (const i of target)
            byPrio[i.priority] = (byPrio[i.priority] ?? 0) + 1;
        const healthGain = reposTouched.map(r => `${r} : +${target.filter(i => i.repo === r).length * 2} pts`);
        return R.ok(R.blocks(R.h1(`Simulation : ${args.scenario}`, '🔮'), R.kpis([{ value: target.length, label: 'items' }, { value: `${totalH}h`, label: `~${(totalH / 6).toFixed(1)}j` }]), R.meta(...Object.entries(byPrio).map(([k, v]) => `${k}=${v}`)), R.blocks(R.h2(`Repos touchés (${reposTouched.length}) — gain health estimé`), R.bullets(healthGain))));
    });
    // ── pattern_learn : recurring behavioural biases ────────────
    defineTool(server, 'pattern_learn', {
        title: 'Détecter les biais récurrents',
        description: 'Quelle catégorie tu closes vite / accumules ? Critical fermés ? Repos en accumulation ?',
    }, async () => {
        const all = await cachedImprovements();
        const done = all.filter(i => i.done);
        const open = all.filter(i => !i.done);
        if (done.length < 3)
            return R.ok('Pas assez d\'historique (≥3 done items requis).');
        const byCat = {};
        for (const i of all) {
            byCat[i.category] ??= { open: 0, done: 0, totalEffort: 0 };
            if (i.done) {
                byCat[i.category].done++;
                byCat[i.category].totalEffort += EFFORT_HOURS[i.effort] ?? 8;
            }
            else
                byCat[i.category].open++;
        }
        const patterns = [];
        for (const [cat, c] of Object.entries(byCat)) {
            if (c.open + c.done < 3)
                continue;
            const ratio = c.done / (c.open + c.done);
            if (ratio > 0.75 && c.open + c.done >= 4)
                patterns.push(`⚡ **${cat}** : tu closes vite (${(ratio * 100).toFixed(0)}% done).`);
            if (ratio < 0.3 && c.open >= 3)
                patterns.push(`🐌 **${cat}** : tu accumules (${c.open} open vs ${c.done} done).`);
        }
        const critDone = done.filter(i => i.priority === 'critical').length;
        const critTotal = all.filter(i => i.priority === 'critical').length;
        const lowOpen = open.filter(i => i.priority === 'low').length;
        if (critTotal > 0)
            patterns.push(`🔥 Critical fermés : ${critDone}/${critTotal} (${Math.round(critDone / critTotal * 100)}%).`);
        if (lowOpen > 5)
            patterns.push(`🦴 ${lowOpen} items 'low' ouverts — bruit de fond à purger ?`);
        const byRepo = {};
        for (const i of all) {
            byRepo[i.repo] ??= { open: 0, done: 0 };
            if (i.done)
                byRepo[i.repo].done++;
            else
                byRepo[i.repo].open++;
        }
        const stuck = Object.entries(byRepo).filter(([, c]) => c.open > c.done * 2 && c.open > 2).map(([r]) => r);
        if (stuck.length)
            patterns.push(`🚧 Repos en accumulation : ${stuck.join(', ')}.`);
        if (patterns.length === 0)
            return R.ok('✓ Pas de pattern marquant. Comportement équilibré.');
        return R.ok(R.blocks(R.h1('Patterns détectés', '📈'), patterns.join('\n')));
    });
    // ── hypothesis : predictive claims log ──────────────────────
    defineTool(server, 'hypothesis', {
        title: 'Hypothèses prédictives',
        description: 'log {claim, repo?, check_after_days?} · list (défaut) · verify {id, outcome}.',
        inputSchema: {
            action: z.enum(['log', 'list', 'verify']),
            claim: z.string().optional(), repo: z.string().optional(),
            check_after_days: z.number().int().min(1).max(180).optional(),
            id: z.string().optional(),
            outcome: z.enum(['confirmed', 'refuted', 'inconclusive']).optional(),
        },
    }, async (args) => {
        const raw = await readNote(HYPOTHESES_PATH);
        const all = raw ? raw.split('\n').filter(Boolean).map(l => { try {
            return JSON.parse(l);
        }
        catch {
            return null;
        } }).filter(Boolean) : [];
        if (args.action === 'log') {
            if (!args.claim)
                return R.fail('claim requis.');
            const id = `h${Date.now().toString(36)}`;
            const entry = { id, date: nowIso(), claim: args.claim, repo: args.repo ?? null, check_after_days: args.check_after_days ?? 30, status: 'open' };
            await fs.writeFile(safeVaultPath(HYPOTHESES_PATH), (raw ?? '') + JSON.stringify(entry) + '\n', 'utf-8');
            return R.ok(`✓ Hypothèse ${id} loggée.`);
        }
        if (args.action === 'verify') {
            if (!args.id || !args.outcome)
                return R.fail('id + outcome requis.');
            const idx = all.findIndex((h) => h.id === args.id);
            if (idx < 0)
                return R.fail(`id "${args.id}" non trouvé.`);
            all[idx].status = args.outcome;
            all[idx].verified_at = nowIso();
            await fs.writeFile(safeVaultPath(HYPOTHESES_PATH), all.map((h) => JSON.stringify(h)).join('\n') + '\n', 'utf-8');
            return R.ok(`✓ Hypothèse ${args.id} : ${args.outcome}`);
        }
        const now = Date.now();
        const open = all.filter((h) => h.status === 'open');
        const due = open.filter((h) => (now - new Date(h.date).getTime()) > h.check_after_days * 86400000);
        if (open.length === 0)
            return R.ok('∅ Aucune hypothèse ouverte.');
        const lines = open.map((h) => {
            const ageD = Math.round((now - new Date(h.date).getTime()) / 86400000);
            const tag = due.includes(h) ? '🔔 À vérifier' : `J+${ageD}/${h.check_after_days}`;
            return `**${h.id}** ${tag} ${h.repo ? `[${h.repo}]` : ''}\n  ${h.claim}`;
        });
        return R.ok(R.blocks(R.h1(`Hypothèses ouvertes (${open.length}, ${due.length} à vérifier)`, '🔬'), lines.join('\n\n')));
    });
    // ── contradiction_check ─────────────────────────────────────
    defineTool(server, 'contradiction_check', {
        title: 'Find contradicting statements on a concept',
        description: 'Cherche des passages avec marqueurs opposés et liste les paires en conflit.',
        inputSchema: { concept: z.string(), limit: z.number().int().min(2).max(10).optional() },
    }, async (args) => {
        const limit = args.limit ?? 4;
        const hits = await smartSearch(args.concept, 20);
        if (hits.length < 2)
            return R.ok(`Pas assez de matériel sur "${args.concept}" pour détecter une contradiction.`);
        const NEG = /\b(non|pas|jamais|aucun|n['’]est|ne\s+\w+\s+pas|never|not|fail|cass[ée]|incorrect|faux|bloqu[ée]|abandonn[ée])\b/i;
        const POS = /\b(oui|toujours|confirm[ée]|exact|vrai|fonctionne|works?|correct|valid[ée]?|done|fait|résolu|fix[ée])\b/i;
        const pos = hits.filter(h => POS.test(h.excerpt) && !NEG.test(h.excerpt));
        const neg = hits.filter(h => NEG.test(h.excerpt) && !POS.test(h.excerpt));
        if (!pos.length || !neg.length) {
            return R.ok(`# ✅ "${args.concept}"\nPas de contradiction détectée (${pos.length} affirmations · ${neg.length} négations).`);
        }
        const pairs = [];
        for (let i = 0; i < Math.min(pos.length, limit); i++) {
            for (let j = 0; j < Math.min(neg.length, limit); j++) {
                const a = new Set(tokenize(pos[i].excerpt));
                const b = new Set(tokenize(neg[j].excerpt));
                const inter = [...a].filter(t => b.has(t)).length;
                if (inter >= 2)
                    pairs.push({ pos: pos[i], neg: neg[j], score: inter });
            }
        }
        pairs.sort((a, b) => b.score - a.score);
        if (!pairs.length)
            return R.ok(`# ⚖️ "${args.concept}"\n${pos.length} affirmations vs ${neg.length} négations mais sans recouvrement de contexte.`);
        const parts = [`# ⚠️ Contradictions sur "${args.concept}" — ${pairs.length} paire(s)`];
        for (const p of pairs.slice(0, limit)) {
            parts.push(`\n**+** _${p.pos.repo}/${p.pos.section}_ — ${p.pos.excerpt.slice(0, 150)}`);
            parts.push(`**−** _${p.neg.repo}/${p.neg.section}_ — ${p.neg.excerpt.slice(0, 150)}`);
            parts.push(`_(overlap=${p.score} tokens)_`);
        }
        return R.ok(parts.join('\n'));
    });
    // ── brain_map : ASCII mind-map of the vault ─────────────────
    defineTool(server, 'brain_map', {
        title: 'ASCII mind-map of the vault',
        description: 'Cartographie visuelle : repos, satellites, activité. ~400 tokens.',
        inputSchema: { sort_by: z.enum(['name', 'activity', 'satellites']).optional() },
    }, async (args) => {
        const data = await loadData();
        const claudeBase = 'GalacticBrain/_claude';
        const repos = [...data.repos];
        const satCount = {};
        try {
            const dirs = await fs.readdir(safeVaultPath(claudeBase)).catch(() => []);
            for (const sub of dirs) {
                const stat2 = await fs.stat(safeVaultPath(`${claudeBase}/${sub}`)).catch(() => null);
                if (!stat2?.isDirectory())
                    continue;
                const files = await fs.readdir(safeVaultPath(`${claudeBase}/${sub}`)).catch(() => []);
                satCount[sub] = files.filter(f => f.endsWith('.md')).length;
            }
        }
        catch { /* none */ }
        if (args.sort_by === 'name')
            repos.sort((a, b) => a.name.localeCompare(b.name));
        else if (args.sort_by === 'satellites')
            repos.sort((a, b) => (satCount[b.name] || 0) - (satCount[a.name] || 0));
        else
            repos.sort((a, b) => b.last_pushed.localeCompare(a.last_pushed));
        const lines = ['🌌 ' + data.github_username + ' / vault'];
        for (let i = 0; i < repos.length; i++) {
            const r = repos[i];
            const isLast = i === repos.length - 1;
            const ageDays = Math.floor((Date.now() - new Date(r.last_pushed).getTime()) / 86400000);
            const ageLabel = ageDays < 7 ? `🔥${ageDays}j` : ageDays < 30 ? `${ageDays}j` : ageDays < 365 ? `${Math.floor(ageDays / 30)}mo` : `${Math.floor(ageDays / 365)}y`;
            const sat = satCount[r.name] || 0;
            lines.push(`${isLast ? '└─' : '├─'} ${r.name} ${r.language ? `[${r.language}]` : ''} ⭐${r.stars} ${ageLabel}${sat > 0 ? ` 🛰${sat}` : ''}`);
            if (r.topics.length > 0 && sat > 0)
                lines.push(`${isLast ? '   ' : '│  '}└─ ${r.topics.slice(0, 4).map(t => '#' + t).join(' ')}`);
        }
        const totalSats = Object.values(satCount).reduce((a, b) => a + b, 0);
        return R.ok('```\n' + lines.join('\n') + '\n```\n' + R.meta(`${repos.length} repos`, `${totalSats} satellites`, `synced ${new Date(data.generated_at).toLocaleDateString('fr-FR')}`));
    });
};
