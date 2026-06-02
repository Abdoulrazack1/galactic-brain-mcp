import { z } from 'zod';
import { defineTool } from '../registry.js';
import { resolveRepo, readNote, writeNote } from '../core/vault.js';
import { escapeMd } from '../core/markdown.js';
import { todayDate as today } from '../core/cache.js';
import * as R from '../render/index.js';
const HEADER = '| Statut | Priorité | Catégorie | Effort | Titre | Rationale | Ajoutée le |\n' +
    '|--------|----------|-----------|--------|-------|-----------|------------|';
export const registerImprovementTools = (server) => {
    defineTool(server, 'add_improvement', {
        title: 'Add an improvement',
        description: 'Append an actionable improvement to a repo backlog.',
        inputSchema: {
            repo: z.string(), title: z.string(), rationale: z.string(),
            priority: z.enum(['critical', 'high', 'medium', 'low']),
            category: z.enum(['perf', 'security', 'ux', 'code-quality', 'testing', 'docs', 'feature', 'bug', 'devops', 'architecture']),
            effort: z.enum(['<1h', '1-4h', '1d', '2-3d', '1w']).optional(),
        },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const filePath = `${settings.improvementsFolder}/${repo.name}.md`;
        let existing = await readNote(filePath);
        if (!existing) {
            existing = `---\nparent_repo: ${repo.name}\nkind: improvements\ngenerated_by: claude\n---\n\n# ⚙️ Améliorations — ${repo.name}\n\n${HEADER}\n`;
        }
        const row = `| [ ] | ${args.priority} | ${args.category} | ${args.effort ?? '1d'} | ${escapeMd(args.title)} | ${escapeMd(args.rationale)} | ${today()} |`;
        await writeNote(filePath, existing + row + '\n');
        return R.ok(`✓ Amélioration ajoutée à ${filePath}`);
    });
    defineTool(server, 'check_improvement', {
        title: 'Mark improvement(s) as done',
        description: 'Coche par match de titre partiel. `title_match` (un) ou `title_matches` (lot — remplace bulk_check).',
        inputSchema: {
            repo: z.string(),
            title_match: z.string().optional(),
            title_matches: z.array(z.string()).optional(),
            resolution: z.string().optional(),
        },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const filePath = `${settings.improvementsFolder}/${repo.name}.md`;
        const existing = await readNote(filePath);
        if (!existing)
            return R.fail(`Pas d'améliorations pour ${repo.name}.`);
        const needles = args.title_matches ?? (args.title_match ? [args.title_match] : []);
        if (needles.length === 0)
            return R.fail('Fournir `title_match` ou `title_matches`.');
        const lines = existing.split('\n');
        const checked = [], missed = [];
        for (const needle of needles) {
            const n = needle.toLowerCase();
            const idx = lines.findIndex(l => l.startsWith('| [ ]') && l.toLowerCase().includes(n));
            if (idx < 0) {
                missed.push(needle);
                continue;
            }
            lines[idx] = lines[idx].replace('| [ ] |', '| [x] |');
            if (args.resolution)
                lines[idx] += ` <!-- ${today()}: ${escapeMd(args.resolution)} -->`;
            checked.push(needle);
        }
        if (checked.length === 0)
            return R.fail(`Aucune amélioration ouverte ne contient : ${missed.join(', ')}`);
        await writeNote(filePath, lines.join('\n'));
        return R.ok(R.blocks(`✓ Coché : ${checked.join(', ')}`, missed.length ? `⚠️ Introuvable : ${missed.join(', ')}` : ''));
    });
    defineTool(server, 'list_improvements', {
        title: 'List improvements',
        description: 'Read the improvements backlog for a repo.',
        inputSchema: { repo: z.string(), only_open: z.boolean().optional() },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const existing = await readNote(`${settings.improvementsFolder}/${repo.name}.md`);
        if (!existing)
            return R.ok(`Aucune amélioration enregistrée pour ${repo.name}.`);
        const lines = existing.split('\n');
        const open = lines.filter(l => l.startsWith('| [ ]')).length;
        const done = lines.filter(l => l.startsWith('| [x]')).length;
        const onlyOpen = args.only_open ?? true;
        const rows = lines.filter(l => onlyOpen ? l.startsWith('| [ ]') : (l.startsWith('| [ ]') || l.startsWith('| [x]')));
        return R.ok(R.blocks(R.h1(`Améliorations ${repo.name}`), R.meta(`${open} ouverte(s)`, `${done} faite(s)`), `${HEADER}\n${rows.join('\n')}`));
    });
    defineTool(server, 'delete_improvement', {
        title: 'Remove an improvement',
        description: 'Permanently removes a row by partial title match.',
        inputSchema: { repo: z.string(), title_match: z.string() },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const filePath = `${settings.improvementsFolder}/${repo.name}.md`;
        const existing = await readNote(filePath);
        if (!existing)
            return R.fail(`Pas d'améliorations pour ${repo.name}.`);
        const needle = args.title_match.toLowerCase();
        const lines = existing.split('\n');
        const filtered = lines.filter(l => {
            const isRow = l.startsWith('| [ ]') || l.startsWith('| [x]');
            return !(isRow && l.toLowerCase().includes(needle));
        });
        const removed = lines.length - filtered.length;
        if (removed === 0)
            return R.fail(`Aucune ligne ne contient "${args.title_match}".`);
        await writeNote(filePath, filtered.join('\n'));
        return R.ok(`✓ ${removed} ligne(s) supprimée(s) du backlog ${repo.name}`);
    });
};
