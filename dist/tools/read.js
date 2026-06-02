import { z } from 'zod';
import { defineTool } from '../registry.js';
import { loadData, readNote, resolveRepo } from '../core/vault.js';
import { splitNote } from '../core/markdown.js';
import { smartSearch } from '../core/search.js';
import * as R from '../render/index.js';
export const registerReadTools = (server) => {
    defineTool(server, 'user_summary', {
        title: 'User profile overview',
        description: 'CHEAP. Always call this FIRST. ~50 tokens.',
    }, async () => {
        const data = await loadData();
        const u = data.user_summary;
        return R.ok(R.blocks(R.h1(data.github_username), R.kpis([
            { value: u.total_repos, label: 'repos' },
            { value: `${u.total_stars}⭐` },
        ]), `top **${u.most_used_language}** · most active **${u.most_active_repo}**`, R.meta(`${u.languages_count} languages`, `synced ${new Date(data.generated_at).toLocaleDateString('fr-FR')}`)));
    });
    defineTool(server, 'list_repos', {
        title: 'List repos (compact)',
        description: 'One-liner per repo.',
        inputSchema: {
            sort_by: z.enum(['stars', 'updated', 'name']).optional(),
            language: z.string().optional(),
            limit: z.number().int().min(1).max(50).optional(),
        },
    }, async (args) => {
        const data = await loadData();
        let repos = data.repos;
        if (args.language)
            repos = repos.filter(r => r.language === args.language);
        if (args.sort_by === 'stars')
            repos = [...repos].sort((a, b) => b.stars - a.stars);
        else if (args.sort_by === 'name')
            repos = [...repos].sort((a, b) => a.name.localeCompare(b.name));
        else
            repos = [...repos].sort((a, b) => b.last_pushed.localeCompare(a.last_pushed));
        repos = repos.slice(0, args.limit ?? 20);
        const lines = repos.map(r => `**${r.name}** [${r.language ?? '?'}] ⭐${r.stars} ${r.topics.slice(0, 3).map(t => '#' + t).join(' ')}`
            + (r.description ? `\n  ${r.description.slice(0, 100)}${r.description.length > 100 ? '…' : ''}` : ''));
        return R.ok(R.blocks(R.meta(`${repos.length} repos`), R.bullets(lines)));
    });
    defineTool(server, 'get_repo_summary', {
        title: 'Get repo summary',
        description: 'Metrics + stack + recent commits ONLY.',
        inputSchema: { name: z.string() },
    }, async (args) => {
        const { repo } = await resolveRepo(args.name);
        const note = await readNote(repo.note_path);
        const sections = note ? splitNote(note) : [];
        const wanted = sections.filter(s => /Métriques|Stack technique|Timeline/.test(s.heading));
        const compact = wanted.map(s => R.blocks(R.h2(s.heading), s.body.slice(0, 500))).join('\n\n');
        return R.ok(R.blocks(R.h1(repo.name), repo.description, R.meta(repo.language && `Language: ${repo.language}`, `⭐${repo.stars}`), compact || '_No detailed note yet._'));
    });
    defineTool(server, 'get_repo_section', {
        title: 'Read ONE section of a repo note',
        description: 'Returns only the requested section.',
        inputSchema: { name: z.string(), section: z.string() },
    }, async (args) => {
        const { repo } = await resolveRepo(args.name);
        const note = await readNote(repo.note_path);
        if (!note)
            return R.fail(`Note non trouvée pour ${repo.name}.`);
        const sections = splitNote(note);
        const q = args.section.toLowerCase();
        const matches = sections.filter(s => s.heading.toLowerCase().includes(q));
        if (matches.length === 0) {
            return R.ok(`Section "${args.section}" non trouvée. Disponibles: ${sections.map(s => `"${s.heading}"`).join(', ')}`);
        }
        const text = matches.map(s => R.blocks(R.h2(s.heading), s.body)).join('\n\n---\n\n');
        return R.ok(text.slice(0, 4000));
    });
    defineTool(server, 'get_repo_full', {
        title: 'Read entire repo note',
        description: 'EXPENSIVE in tokens.',
        inputSchema: { name: z.string() },
    }, async (args) => {
        const { repo } = await resolveRepo(args.name);
        const note = await readNote(repo.note_path);
        return R.ok(note ?? '❌ Note non disponible.');
    });
    defineTool(server, 'search_brain', {
        title: 'Smart search across all notes',
        description: 'BM25-ranked search.',
        inputSchema: { query: z.string(), limit: z.number().int().min(1).max(10).optional() },
    }, async (args) => {
        const results = await smartSearch(args.query, args.limit ?? 5);
        if (results.length === 0)
            return R.ok(`Aucun résultat pour "${args.query}"`);
        const lines = results.map((r, i) => R.blocks(`### ${i + 1}. **${r.repo}** › ${r.section} ${R.meta(`score ${r.score}`)}`, `> ${r.excerpt}`, R.meta(`path: ${r.notePath}`)));
        return R.ok(R.blocks(R.meta(`${results.length} matches`), lines.join('\n\n')));
    });
    defineTool(server, 'get_stack', {
        title: 'Tech stack breakdown',
        description: 'Tech stack by category. ~200 tokens.',
        inputSchema: {
            category: z.enum(['frontend', 'backend', 'database', 'devops', 'ml', 'mobile', 'tooling', 'language', 'other']).optional(),
        },
    }, async (args) => {
        const data = await loadData();
        let stack = data.stack;
        if (args.category)
            stack = stack.filter(s => s.category === args.category);
        const grouped = {};
        stack.forEach(s => { (grouped[s.category] ??= []).push(s); });
        const lines = Object.entries(grouped).map(([cat, items]) => `**${cat.toUpperCase()}**: ${items.map(t => `${t.icon}${t.name}(×${t.count})`).join(' · ')}`);
        return R.ok(R.blocks(R.h1(`Stack ${data.github_username}`), lines.join('\n')));
    });
    defineTool(server, 'get_topics', {
        title: 'Cross-cutting topics',
        description: 'Topics shared between ≥2 repos.',
        inputSchema: { min_repos: z.number().int().min(1).optional() },
    }, async (args) => {
        const data = await loadData();
        const min = args.min_repos ?? 2;
        const items = data.topic_constellations
            .filter(c => c.repo_names.length >= min)
            .sort((a, b) => b.repo_names.length - a.repo_names.length);
        if (items.length === 0)
            return R.ok('No shared topics.');
        return R.ok(R.blocks(R.meta(`${items.length} shared topics`), R.bullets(items.map(c => `**#${c.topic}**: ${c.repo_names.join(', ')}`))));
    });
    defineTool(server, 'read_note', {
        title: 'Read a vault note by path',
        description: 'Vault-relative paths only — absolute paths and `..` refused.',
        inputSchema: { path: z.string() },
    }, async (args) => {
        try {
            const note = await readNote(args.path);
            if (!note)
                return R.fail(`Note "${args.path}" introuvable.`);
            return R.ok(note.length > 8000 ? note.slice(0, 8000) + '\n\n_(truncated)_' : note);
        }
        catch (e) {
            return R.fail(e.message);
        }
    });
};
