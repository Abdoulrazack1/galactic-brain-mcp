import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs/promises';
import { defineTool } from '../registry.js';
import { loadData, readNote, writeNote, deleteFile, noteExists, resolveRepo, resolveWriteConflict, safeVaultPath, } from '../core/vault.js';
import { buildFrontmatter, parseFrontmatter, slug, escapeMd } from '../core/markdown.js';
import { nowIso, todayDate } from '../core/cache.js';
import * as R from '../render/index.js';
const KIND_EMOJI = { conversation: '💬', reflection: '🧬', note: '📝' };
export const registerNoteTools = (server) => {
    // ── create_satellite_note (absorbs add_conversation + add_reflection) ──
    defineTool(server, 'create_satellite_note', {
        title: 'Créer une note satellite',
        description: 'Écriture générique sous _claude/. kind=conversation → utilise `summary` ; kind=reflection → utilise `implications`. Remplace les anciens add_conversation / add_reflection.',
        inputSchema: {
            repo: z.string(),
            title: z.string(),
            content: z.string().optional(),
            kind: z.string().optional().describe('note (défaut) | conversation | reflection | …'),
            summary: z.string().optional().describe('kind=conversation: la ligne de résumé citée'),
            implications: z.array(z.string()).optional().describe('kind=reflection: liste d\'implications'),
            tags: z.array(z.string()).optional(),
            conflict_strategy: z.enum(['error', 'overwrite', 'append', 'version']).optional(),
        },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const kind = args.kind ?? 'note';
        const emoji = KIND_EMOJI[kind] ?? '';
        const filePath = `${settings.claudeFolder}/${repo.name}/${todayDate()}-${kind}-${slug(args.title)}.md`;
        const tags = (args.tags ?? []).concat(['claude', kind, `repo/${repo.name}`]);
        const impl = (args.implications ?? []).map(i => `- ${i}`).join('\n');
        const body = [
            `# ${emoji ? emoji + ' ' : ''}${args.title}`,
            args.summary ? `> ${escapeMd(args.summary)}` : '',
            args.content ?? '',
            impl ? `## Implications\n\n${impl}` : '',
        ].filter(Boolean).join('\n\n') + '\n';
        const full = buildFrontmatter({ parent_repo: repo.name, kind, created: nowIso(), tags }) + '\n' + body;
        try {
            const { finalPath, mode } = await resolveWriteConflict(filePath, args.conflict_strategy ?? 'error');
            if (mode === 'append') {
                const prev = (await readNote(finalPath)) ?? '';
                await writeNote(finalPath, prev + `\n\n---\n\n## Update ${nowIso()}\n\n${body}`);
            }
            else {
                await writeNote(finalPath, full);
            }
            return R.ok(`✓ Note satellite créée : ${finalPath}`);
        }
        catch (e) {
            return R.fail(e.message);
        }
    });
    // ── update_satellite ────────────────────────────────────────
    defineTool(server, 'update_satellite', {
        title: 'Update an existing satellite',
        description: 'Replace body of an existing satellite (par path, ou repo+slug).',
        inputSchema: {
            path: z.string().optional(), repo: z.string().optional(), slug: z.string().optional(),
            title: z.string().optional(), content: z.string(), add_tags: z.array(z.string()).optional(),
        },
    }, async (args) => {
        let target = args.path;
        if (!target) {
            if (!args.repo || !args.slug)
                return R.fail('Fournir soit `path`, soit (`repo` + `slug`).');
            const { repo, settings } = await resolveRepo(args.repo);
            const dir = `${settings.claudeFolder}/${repo.name}`;
            let files = [];
            try {
                files = await fs.readdir(safeVaultPath(dir));
            }
            catch {
                return R.fail(`Pas de dossier satellite pour ${repo.name}.`);
            }
            const matches = files.filter(f => f.endsWith('.md') && f.toLowerCase().includes(args.slug.toLowerCase()));
            if (matches.length === 0)
                return R.fail(`Aucun satellite ne matche "${args.slug}".\nFichiers : ${files.join(', ')}`);
            if (matches.length > 1)
                return R.fail(`${matches.length} candidats — précisez :\n${matches.map(m => '  - ' + m).join('\n')}`);
            target = `${dir}/${matches[0]}`;
        }
        const existing = await readNote(target);
        if (existing == null)
            return R.fail(`"${target}" n'existe pas.`);
        const { fm } = parseFrontmatter(existing);
        fm.last_updated = nowIso();
        if (args.add_tags?.length) {
            const tags = Array.isArray(fm.tags) ? fm.tags : (fm.tags ? [fm.tags] : []);
            for (const t of args.add_tags)
                if (!tags.includes(t))
                    tags.push(t);
            fm.tags = tags;
        }
        const heading = args.title ? `# ${args.title}` : '';
        await writeNote(target, buildFrontmatter(fm) + (heading ? '\n' + heading + '\n\n' : '\n') + args.content + '\n');
        return R.ok(`✓ Satellite mis à jour : ${target}`);
    });
    // ── delete_satellite ────────────────────────────────────────
    defineTool(server, 'delete_satellite', {
        title: 'Delete a Claude satellite note',
        description: 'SAFETY: only deletes inside _claude/. confirm=true requis.',
        inputSchema: {
            path: z.string().optional(), repo: z.string().optional(), slug: z.string().optional(), confirm: z.boolean().optional(),
        },
    }, async (args) => {
        let target = args.path;
        if (!target) {
            if (!args.repo || !args.slug)
                return R.fail('Fournir soit `path`, soit (`repo` + `slug`).');
            const { repo, settings } = await resolveRepo(args.repo);
            const dir = `${settings.claudeFolder}/${repo.name}`;
            let files = [];
            try {
                files = await fs.readdir(safeVaultPath(dir));
            }
            catch {
                return R.fail(`Pas de dossier satellite pour ${repo.name}.`);
            }
            const matches = files.filter(f => f.endsWith('.md') && f.toLowerCase().includes(args.slug.toLowerCase()));
            if (matches.length === 0)
                return R.fail(`Aucun satellite ne matche "${args.slug}".\nFichiers : ${files.join(', ')}`);
            if (matches.length > 1)
                return R.fail(`${matches.length} candidats — préciser :\n${matches.map(m => '  - ' + m).join('\n')}`);
            target = `${dir}/${matches[0]}`;
        }
        const norm = target.replace(/\\/g, '/');
        if (!norm.includes('/_claude/') && !norm.includes('GalacticBrain/_claude')) {
            return R.fail(`Refusé : delete_satellite ne supprime QUE sous _claude/. Reçu : ${target}`);
        }
        if (!(await noteExists(target)))
            return R.fail(`"${target}" n'existe pas.`);
        if (args.confirm !== true)
            return R.ok(`⚠️ DRY-RUN : prêt à supprimer\n  ${target}\n\nRappeler avec confirm=true pour exécuter.`);
        await deleteFile(target);
        return R.ok(`🗑 Satellite supprimé : ${target}`);
    });
    // ── list_satellites ─────────────────────────────────────────
    defineTool(server, 'list_satellites', {
        title: 'List Claude satellite notes',
        description: 'With date, kind, size. Filter by kind.',
        inputSchema: { repo: z.string(), kind: z.string().optional(), limit: z.number().int().min(1).max(50).optional() },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const dir = `${settings.claudeFolder}/${repo.name}`;
        let entries = [];
        try {
            const files = (await fs.readdir(safeVaultPath(dir))).filter(f => f.endsWith('.md'));
            for (const f of files) {
                const content = await readNote(`${dir}/${f}`);
                if (!content)
                    continue;
                const { fm } = parseFrontmatter(content);
                const stat = await fs.stat(safeVaultPath(`${dir}/${f}`));
                entries.push({ file: f, kind: fm.kind ?? 'note', created: fm.created ?? null, bytes: stat.size });
            }
        }
        catch {
            return R.ok(`Aucun satellite Claude pour ${repo.name}.`);
        }
        if (entries.length === 0)
            return R.ok(`Aucun satellite Claude pour ${repo.name}.`);
        if (args.kind)
            entries = entries.filter(e => e.kind === args.kind);
        entries.sort((a, b) => (b.created ?? '').localeCompare(a.created ?? ''));
        const lines = entries.slice(0, args.limit ?? 20).map(e => `\`${e.file.replace(/\.md$/, '')}\`\n    ${e.created?.slice(0, 10) ?? '?'} · **${e.kind}** · ${(e.bytes / 1024).toFixed(1)} KB`);
        return R.ok(R.blocks(R.h1(`${entries.length} satellite(s) — ${repo.name}${args.kind ? ` (kind=${args.kind})` : ''}`), R.bullets(lines), R.meta(`Folder: ${dir}/`)));
    });
    // ── save_session ────────────────────────────────────────────
    defineTool(server, 'save_session', {
        title: 'Save the current session',
        description: 'CALL ONLY when user explicitly asks. Double-write Suivi.md + satellite.',
        inputSchema: {
            repo: z.string(), actions: z.array(z.string()),
            remarks: z.array(z.string()).optional(), improvements: z.array(z.string()).optional(),
        },
    }, async (args) => {
        const { repo, settings } = await resolveRepo(args.repo);
        const filePath = `Projets/${repo.name}/Suivi.md`;
        const existing = (await readNote(filePath)) ?? `---\nparent_repo: ${repo.name}\nkind: session_log\n---\n\n`;
        let insertAt = 0;
        const fmEnd = existing.indexOf('\n---\n', 4);
        if (existing.startsWith('---\n') && fmEnd > 0)
            insertAt = fmEnd + 5;
        const session = `## Session du ${todayDate()} — ${nowIso().slice(11, 16)}\n\n` +
            `### 🔹 Actions / décisions\n${args.actions.map(a => `- ${a}`).join('\n')}\n\n` +
            `${args.remarks?.length ? `### 🔹 Remarques & blocages\n${args.remarks.map(r => `- ${r}`).join('\n')}\n\n` : ''}` +
            `${args.improvements?.length ? `### 🔹 Améliorations potentielles\n${args.improvements.map(i => `- ${i}`).join('\n')}\n\n` : ''}---\n\n`;
        await writeNote(filePath, existing.slice(0, insertAt) + session + existing.slice(insertAt));
        let satellite = `${settings.claudeFolder}/${repo.name}/${todayDate()}-session.md`;
        satellite = (await resolveWriteConflict(satellite, 'version')).finalPath;
        await writeNote(satellite, buildFrontmatter({ parent_repo: repo.name, kind: 'session', created: nowIso(), mirror_of: filePath }) + '\n' + session);
        return R.ok(`✓ Session sauvegardée\n  → ${filePath}\n  → ${satellite}`);
    });
    // ── quick_note (absorbs bookmark via kind) ──────────────────
    defineTool(server, 'quick_note', {
        title: 'Capture rapide d\'une idée',
        description: 'Drop une note SANS ceremony. Repo mentionné = routé, sinon _inbox. ~20 tokens.',
        inputSchema: { text: z.string(), repo: z.string().optional() },
    }, async (args) => {
        const data = await loadData();
        let target = args.repo;
        if (!target) {
            const lc = args.text.toLowerCase();
            target = data.repos.find(r => lc.includes(r.name.toLowerCase()))?.name;
        }
        const today = todayDate();
        const s = slug(args.text.slice(0, 40));
        if (target) {
            const repo = data.repos.find(r => r.name.toLowerCase() === target.toLowerCase());
            if (!repo)
                return R.fail(`Repo "${target}" non trouvé.`);
            const folder = path.dirname(repo.note_path).split(path.sep).join('/') + '/_claude/' + repo.name;
            await fs.mkdir(safeVaultPath(folder), { recursive: true });
            await writeNote(`${folder}/${today}-note-${s}.md`, `---\nparent_repo: ${repo.name}\nkind: note\ncreated: ${nowIso()}\n---\n\n${args.text}\n`);
            return R.ok(`✓ → ${repo.name}/${s}`);
        }
        const folder = 'GalacticBrain/_inbox';
        await fs.mkdir(safeVaultPath(folder), { recursive: true });
        await writeNote(`${folder}/${today}-${s}.md`, `# ${args.text.split('\n')[0].slice(0, 80)}\n\n${args.text}\n\n_captured ${nowIso()}_`);
        return R.ok(`✓ → _inbox/${s}`);
    });
    // ── vault_stats ─────────────────────────────────────────────
    defineTool(server, 'vault_stats', {
        title: 'Stats across the brain',
        description: 'Counts by kind, total size, recent activity.',
    }, async () => {
        const data = await loadData();
        const claudeBase = 'GalacticBrain/_claude';
        let totalSatellites = 0, totalBytes = 0;
        const byKind = {}, byRepo = {};
        let latestCreated = '';
        try {
            const dirs = await fs.readdir(safeVaultPath(claudeBase));
            for (const sub of dirs) {
                const subRel = `${claudeBase}/${sub}`;
                const stat = await fs.stat(safeVaultPath(subRel)).catch(() => null);
                if (!stat?.isDirectory())
                    continue;
                const files = (await fs.readdir(safeVaultPath(subRel)).catch(() => [])).filter(f => f.endsWith('.md'));
                for (const f of files) {
                    const content = await readNote(`${subRel}/${f}`);
                    if (!content)
                        continue;
                    const { fm } = parseFrontmatter(content);
                    const fst = await fs.stat(safeVaultPath(`${subRel}/${f}`));
                    totalSatellites++;
                    totalBytes += fst.size;
                    const k = fm.kind ?? 'note';
                    byKind[k] = (byKind[k] ?? 0) + 1;
                    byRepo[sub] = (byRepo[sub] ?? 0) + 1;
                    if (fm.created && fm.created > latestCreated)
                        latestCreated = fm.created;
                }
            }
        }
        catch { /* none */ }
        const kindLines = Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} : ${n}`);
        const topRepos = Object.entries(byRepo).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([r, n]) => `${r} : ${n}`);
        return R.ok(R.blocks(R.h1('Vault stats', '🌌'), R.kpis([
            { value: data.repos.length, label: 'repos' },
            { value: totalSatellites, label: 'satellites' },
            { value: `${(totalBytes / 1024).toFixed(1)} KB` },
        ]), R.meta(`Dernière activité : ${latestCreated || 'jamais'}`), R.blocks(R.h2('Par kind'), R.bullets(kindLines.length ? kindLines : ['(aucun)'])), R.blocks(R.h2('Top repos'), R.bullets(topRepos.length ? topRepos : ['(aucun)']))));
    });
};
