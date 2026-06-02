import { z } from 'zod';
import * as fs from 'fs/promises';
import { defineTool } from '../registry.js';
import { readNote, readJson, writeJson, safeVaultPath } from '../core/vault.js';
import { GOALS_PATH, DECISIONS_PATH } from '../core/config.js';
import { nowIso, todayDate } from '../core/cache.js';
import { cachedImprovements, PRIORITY_WEIGHT, CATEGORY_WEIGHT, EFFORT_HOURS } from '../core/improvements.js';
import * as R from '../render/index.js';
export const registerPlanningTools = (server) => {
    // ── goals (absorbs task/deadlines) ──────────────────────────
    defineTool(server, 'goals', {
        title: 'Objectifs long-terme',
        description: 'list (défaut) · add {title, deadline?, repo?} · complete {title_match} · remove {title_match}.',
        inputSchema: {
            action: z.enum(['list', 'add', 'complete', 'remove']).optional(),
            title: z.string().optional(), deadline: z.string().optional(),
            repo: z.string().optional(), title_match: z.string().optional(),
        },
    }, async (args) => {
        const action = args.action ?? 'list';
        const goals = await readJson(GOALS_PATH, []);
        if (action === 'add') {
            if (!args.title)
                return R.fail('title requis.');
            goals.push({ title: args.title, deadline: args.deadline ?? null, repo: args.repo ?? null, created: todayDate(), done: false });
            await writeJson(GOALS_PATH, goals);
            return R.ok(`✓ Objectif ajouté : ${args.title}`);
        }
        if (action === 'complete' || action === 'remove') {
            const needle = (args.title_match ?? '').toLowerCase();
            const idx = goals.findIndex((g) => g.title.toLowerCase().includes(needle));
            if (idx < 0)
                return R.fail(`"${args.title_match}" non trouvé.`);
            if (action === 'complete') {
                goals[idx].done = true;
                goals[idx].completed = todayDate();
            }
            else
                goals.splice(idx, 1);
            await writeJson(GOALS_PATH, goals);
            return R.ok(`✓ ${action} : ${args.title_match}`);
        }
        if (goals.length === 0)
            return R.ok('∅ Aucun objectif. Utilise `goals action:add title:"..."`.');
        const now = Date.now();
        const lines = goals.map((g) => {
            let suffix = '';
            if (g.deadline) {
                const days = Math.round((new Date(g.deadline).getTime() - now) / 86400000);
                suffix = ` · ${days >= 0 ? `J-${days}` : `+${-days}j retard`}`;
            }
            if (g.repo)
                suffix += ` · [${g.repo}]`;
            return `${g.done ? '✅' : '🎯'} ${g.title}${suffix}`;
        });
        return R.ok(R.blocks(R.h1(`Objectifs (${goals.length})`, '🎯'), lines.join('\n')));
    });
    // ── decision (append-only JSONL) ────────────────────────────
    defineTool(server, 'decision', {
        title: 'Logger ou consulter une décision',
        description: 'log {repo?, title, reason, alternatives?} · list {repo?, limit?}. Rationale durable d\'architecture.',
        inputSchema: {
            action: z.enum(['log', 'list']),
            repo: z.string().optional(), title: z.string().optional(),
            reason: z.string().optional(), alternatives: z.string().optional(),
            limit: z.number().int().min(1).max(50).optional(),
        },
    }, async (args) => {
        if (args.action === 'log') {
            if (!args.title || !args.reason)
                return R.fail('title + reason requis.');
            const entry = { date: nowIso(), repo: args.repo ?? null, title: args.title, reason: args.reason, alternatives: args.alternatives ?? null };
            const existing = await readNote(DECISIONS_PATH);
            await fs.writeFile(safeVaultPath(DECISIONS_PATH), (existing ?? '') + JSON.stringify(entry) + '\n', 'utf-8');
            return R.ok(`✓ Décision loggée : ${args.title}`);
        }
        const raw = await readNote(DECISIONS_PATH);
        if (!raw)
            return R.ok('∅ Aucune décision loggée.');
        let entries = raw.split('\n').filter(Boolean).map(l => { try {
            return JSON.parse(l);
        }
        catch {
            return null;
        } }).filter(Boolean);
        if (args.repo)
            entries = entries.filter(e => e.repo === args.repo);
        entries = entries.slice(-(args.limit ?? 10)).reverse();
        const lines = entries.map(e => `**${(e.date ?? '').slice(0, 10)}** · ${e.repo ?? 'cross'}\n  ${e.title}\n  _${(e.reason ?? e.text ?? '').slice(0, 120)}_`);
        return R.ok(R.blocks(R.h1(`Décisions (${entries.length})`, '📜'), lines.join('\n\n')));
    });
    // ── sprint_plan (calibration loop removed → effort brut) ────
    defineTool(server, 'sprint_plan', {
        title: 'Planifier un sprint N jours',
        description: 'Pack le backlog en plan jour-par-jour (6h productives/j), groupé par repo pour limiter les context-switches.',
        inputSchema: {
            days: z.number().min(1).max(14),
            repo: z.string().optional(),
            min_priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
        },
    }, async (args) => {
        const budgetTotal = args.days * 6;
        const all = await cachedImprovements();
        let pool = all.filter(i => !i.done);
        if (args.repo)
            pool = pool.filter(i => i.repo.toLowerCase() === args.repo.toLowerCase());
        const priorities = ['critical', 'high', 'medium', 'low'];
        const minIdx = priorities.indexOf(args.min_priority ?? 'low');
        pool = pool.filter(i => priorities.indexOf(i.priority) <= minIdx);
        const scored = pool.map(i => {
            const h = EFFORT_HOURS[i.effort] ?? 8;
            return { ...i, calibH: h, score: ((PRIORITY_WEIGHT[i.priority] ?? 1) * (CATEGORY_WEIGHT[i.category] ?? 1)) / h };
        }).sort((a, b) => b.score - a.score);
        const dayBudget = 6;
        const daysOut = [];
        let usedH = 0;
        let currentDay = { n: 1, items: [], hoursUsed: 0 };
        for (const item of scored) {
            if (usedH + item.calibH > budgetTotal * 1.05)
                continue;
            if (currentDay.hoursUsed + item.calibH > dayBudget * 1.1) {
                if (currentDay.items.length > 0)
                    daysOut.push(currentDay);
                if (daysOut.length >= args.days)
                    break;
                currentDay = { n: daysOut.length + 1, items: [], hoursUsed: 0 };
            }
            currentDay.items.push(item);
            currentDay.hoursUsed += item.calibH;
            usedH += item.calibH;
        }
        if (currentDay.items.length > 0)
            daysOut.push(currentDay);
        if (daysOut.length === 0)
            return R.ok(`∅ Aucune tâche dans le budget de ${args.days}j.`);
        const lines = daysOut.slice(0, args.days).map(d => `### Jour ${d.n} — ${d.hoursUsed.toFixed(1)}h\n` +
            d.items.map(i => `  - **[${i.repo}]** ${i.title.slice(0, 60)} _(${i.priority}/${i.category}, ${i.calibH.toFixed(1)}h)_`).join('\n'));
        return R.ok(R.blocks(R.h1(`Sprint ${args.days}j — ${usedH.toFixed(1)}/${budgetTotal}h planifiées`, '📅'), lines.join('\n\n')));
    });
};
