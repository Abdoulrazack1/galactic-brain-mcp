import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs/promises';
import { defineTool } from '../registry.js';
import { loadData, resolveRepo, readNote } from '../core/vault.js';
import { cachedImprovements } from '../core/improvements.js';
import { cachedSatellites } from '../core/satellites.js';
import { resolveRepoPath, walkRepo, BINARY_EXT, EXCLUDE_DIRS, REPO_BASES } from '../core/repos-fs.js';
import * as R from '../render/index.js';
export const registerRepoTools = (server) => {
    // ── repo : unified local-filesystem access (tree/file/grep/meta) ──
    defineTool(server, 'repo', {
        title: '🗂️ Accès filesystem local d\'un repo (tree/file/grep/meta)',
        description: 'Lit le code source réel sur disque. mode=tree (arborescence) · file (lit un fichier, range optionnel) · grep (regex file:line:match) · meta (package.json/README/.env/schema). Compact, token-économe.',
        inputSchema: {
            mode: z.enum(['tree', 'file', 'grep', 'meta']),
            repo: z.string().describe('Nom du repo (ex: "Cycling")'),
            // tree
            depth: z.number().int().min(1).max(6).optional(),
            max_entries: z.number().int().min(10).max(500).optional(),
            subpath: z.string().optional(),
            // file
            path: z.string().optional().describe('mode=file: chemin relatif du fichier'),
            start_line: z.number().int().min(1).optional(),
            end_line: z.number().int().min(1).optional(),
            max_lines: z.number().int().min(1).max(2000).optional(),
            // grep
            pattern: z.string().optional().describe('mode=grep: regex/string'),
            glob: z.string().optional(),
            limit: z.number().int().min(1).max(100).optional(),
            case_sensitive: z.boolean().optional(),
        },
    }, async (args) => {
        const repoAbs = await resolveRepoPath(args.repo);
        if (!repoAbs) {
            return R.fail(`Repo "${args.repo}" introuvable.\nBases testées : ${REPO_BASES.join(', ')}.\nDéfinir GALACTIC_REPOS_BASE pour ajouter une base.`);
        }
        if (args.mode === 'tree') {
            const root = args.subpath ? path.join(repoAbs, args.subpath) : repoAbs;
            try {
                const st = await fs.stat(root);
                if (!st.isDirectory())
                    throw new Error();
            }
            catch {
                return R.fail(`Sous-chemin invalide : "${args.subpath || ''}"`);
            }
            const entries = await walkRepo(root, { maxDepth: args.depth ?? 2, maxEntries: args.max_entries ?? 150 });
            if (entries.length === 0)
                return R.ok('_(répertoire vide ou tout exclu)_');
            const lines = [args.subpath ? `${args.repo}/${args.subpath}` : args.repo];
            for (const e of entries) {
                lines.push(`${'  '.repeat(e.depth)}${e.isDir ? '📂' : '·'} ${e.rel.split('/').pop()}`);
            }
            return R.ok('```\n' + lines.join('\n') + '\n```\n' + R.meta(`${entries.length} entries · depth ≤ ${args.depth ?? 2}`));
        }
        if (args.mode === 'file') {
            if (!args.path)
                return R.fail('mode=file requiert `path`.');
            const ext = path.extname(args.path).toLowerCase();
            if (BINARY_EXT.has(ext))
                return R.ok(`⚠️ Fichier binaire (${ext}) — lecture ignorée.`);
            const abs = path.join(repoAbs, args.path);
            let content;
            try {
                const st = await fs.stat(abs);
                if (st.size > 2 * 1024 * 1024)
                    return R.ok(`⚠️ Fichier trop grand (${Math.round(st.size / 1024)} ko). Utilise start_line/end_line ou mode=grep.`);
                content = await fs.readFile(abs, 'utf8');
            }
            catch {
                return R.fail(`Fichier introuvable : ${args.path}`);
            }
            const lines = content.split('\n');
            const total = lines.length;
            const start = Math.max(1, args.start_line || 1);
            const end = args.end_line ? Math.min(total, args.end_line) : Math.min(total, start + (args.max_lines ?? 300) - 1);
            const slice = lines.slice(start - 1, end);
            const body = slice.map((l, i) => `${String(start + i).padStart(4)}  ${l}`).join('\n');
            return R.ok(`**${args.repo}/${args.path} · lignes ${start}-${end}/${total}**\n\`\`\`${ext.replace('.', '')}\n${body}\n\`\`\``);
        }
        if (args.mode === 'grep') {
            if (!args.pattern)
                return R.fail('mode=grep requiert `pattern`.');
            const root = args.subpath ? path.join(repoAbs, args.subpath) : repoAbs;
            const limit = args.limit ?? 30;
            const flags = args.case_sensitive ? '' : 'i';
            let re;
            try {
                re = new RegExp(args.pattern, flags);
            }
            catch (e) {
                return R.fail(`Regex invalide : ${e.message}`);
            }
            let extFilter = null;
            if (args.glob) {
                const g = String(args.glob).toLowerCase().replace(/^\*?\.?/, '');
                if (g)
                    extFilter = '.' + g;
            }
            const results = [];
            let filesScanned = 0;
            async function scan(rel) {
                if (results.length >= limit)
                    return;
                let entries;
                try {
                    entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
                }
                catch {
                    return;
                }
                for (const e of entries) {
                    if (results.length >= limit)
                        return;
                    if (EXCLUDE_DIRS.has(e.name))
                        continue;
                    if (e.name.startsWith('.') && e.name !== '.github')
                        continue;
                    const childRel = rel ? `${rel}/${e.name}` : e.name;
                    if (e.isDirectory()) {
                        await scan(childRel);
                        continue;
                    }
                    const ext = path.extname(e.name).toLowerCase();
                    if (BINARY_EXT.has(ext))
                        continue;
                    if (extFilter && ext !== extFilter)
                        continue;
                    try {
                        const st = await fs.stat(path.join(root, childRel));
                        if (st.size > 1024 * 1024)
                            continue;
                        const lines = (await fs.readFile(path.join(root, childRel), 'utf8')).split('\n');
                        filesScanned++;
                        for (let i = 0; i < lines.length; i++) {
                            if (results.length >= limit)
                                break;
                            if (re.test(lines[i])) {
                                const trim = lines[i].trim();
                                results.push(`${args.subpath ? args.subpath + '/' : ''}${childRel}:${i + 1}: ${trim.length > 160 ? trim.slice(0, 160) + '…' : trim}`);
                            }
                        }
                    }
                    catch { /* skip file */ }
                }
            }
            await scan('');
            if (results.length === 0)
                return R.ok(`Aucun match pour /${args.pattern}/${flags} dans ${args.repo} (${filesScanned} fichiers scannés).`);
            const more = results.length >= limit ? ` _(tronqué à ${limit})_` : '';
            return R.ok(`**${results.length} match(s)** dans ${args.repo}${more}\n\n\`\`\`\n${results.join('\n')}\n\`\`\``);
        }
        // mode === 'meta'
        const parts = [R.h1(`${args.repo} · meta`)];
        const pkgChecks = [
            { f: 'package.json', kind: 'node' }, { f: 'pyproject.toml', kind: 'python' },
            { f: 'requirements.txt', kind: 'python-req' }, { f: 'Cargo.toml', kind: 'rust' },
            { f: 'go.mod', kind: 'go' }, { f: 'composer.json', kind: 'php' },
        ];
        for (const pc of pkgChecks) {
            try {
                const c = await fs.readFile(path.join(repoAbs, pc.f), 'utf8');
                if (pc.kind === 'node') {
                    const json = JSON.parse(c);
                    const deps = Object.keys(json.dependencies || {});
                    const devDeps = Object.keys(json.devDependencies || {});
                    const scripts = Object.keys(json.scripts || {});
                    parts.push(`\n## 📦 ${pc.f} (Node)`);
                    if (json.name)
                        parts.push(`- name: \`${json.name}\` ${json.version ? '· v' + json.version : ''}`);
                    if (json.description)
                        parts.push(`- desc: ${json.description}`);
                    if (scripts.length)
                        parts.push(`- scripts: ${scripts.slice(0, 8).join(', ')}${scripts.length > 8 ? '…' : ''}`);
                    if (deps.length)
                        parts.push(`- deps (${deps.length}): ${deps.slice(0, 12).join(', ')}${deps.length > 12 ? '…' : ''}`);
                    if (devDeps.length)
                        parts.push(`- devDeps (${devDeps.length}): ${devDeps.slice(0, 8).join(', ')}${devDeps.length > 8 ? '…' : ''}`);
                }
                else {
                    parts.push(`\n## 📦 ${pc.f} (${pc.kind})`);
                    parts.push('```\n' + c.split('\n').slice(0, 25).join('\n') + (c.split('\n').length > 25 ? '\n…' : '') + '\n```');
                }
                break;
            }
            catch { /* next */ }
        }
        for (const r of ['README.md', 'README.rst', 'README.txt', 'README']) {
            try {
                const head = (await fs.readFile(path.join(repoAbs, r), 'utf8')).split('\n').slice(0, 25).join('\n');
                parts.push(`\n## 📖 ${r} (head)`);
                parts.push(head.length > 800 ? head.slice(0, 800) + '\n…' : head);
                break;
            }
            catch { /* next */ }
        }
        try {
            const vars = (await fs.readFile(path.join(repoAbs, '.env.example'), 'utf8')).split('\n')
                .map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => l.split('=')[0]);
            if (vars.length) {
                parts.push(`\n## 🔐 .env.example (${vars.length} vars)`);
                parts.push(vars.map(v => '- `' + v + '`').join('\n'));
            }
        }
        catch { /* none */ }
        for (const s of ['schema.sql', 'schema.prisma', 'migrations/init.sql', 'db/schema.sql']) {
            try {
                const c = await fs.readFile(path.join(repoAbs, s), 'utf8');
                const tables = [...c.matchAll(/CREATE TABLE(?:\s+IF NOT EXISTS)?\s+`?(\w+)`?/gi)].map(m => m[1]);
                if (tables.length) {
                    parts.push(`\n## 🗄️ ${s} (${tables.length} tables)`);
                    parts.push(tables.map(t => '- `' + t + '`').join('\n'));
                }
                break;
            }
            catch { /* next */ }
        }
        const entries = await walkRepo(repoAbs, { maxDepth: 6, maxEntries: 5000 });
        const byExt = {};
        for (const e of entries) {
            if (e.isDir)
                continue;
            const ext = path.extname(e.rel).toLowerCase() || '(noext)';
            byExt[ext] = (byExt[ext] || 0) + 1;
        }
        const topExt = Object.entries(byExt).sort((a, b) => b[1] - a[1]).slice(0, 8);
        parts.push(`\n## 📊 Fichiers (top extensions)`);
        parts.push(topExt.map(([ext, n]) => `- \`${ext}\` ×${n}`).join('  '));
        return R.ok(parts.join('\n'));
    });
    // ── repo_health ─────────────────────────────────────────────
    defineTool(server, 'repo_health', {
        title: 'Repo health score (0-100)',
        description: 'Score composite : récence + ratio improvements résolues + satellites + doc. Classement de tous les repos.',
        inputSchema: { name: z.string().optional() },
    }, async (args) => {
        const data = await loadData();
        const allImp = await cachedImprovements();
        const sats = await cachedSatellites();
        const now = Date.now();
        let repos = data.repos;
        if (args.name)
            repos = repos.filter(r => r.name.toLowerCase() === args.name.toLowerCase());
        const scored = repos.map(r => {
            const daysSincePush = (now - new Date(r.last_pushed).getTime()) / 86400000;
            const recencyScore = Math.max(0, 30 - daysSincePush) / 30 * 30;
            const imp = allImp.filter(i => i.repo === r.name);
            const open = imp.filter(i => !i.done).length;
            const done = imp.filter(i => i.done).length;
            const total = open + done;
            const resolveScore = (total > 0 ? done / total : 0.5) * 25;
            const openPenalty = Math.min(open * 2, 20);
            const satCount = sats.filter(s => s.repo === r.name).length;
            const satScore = Math.min(satCount * 5, 20);
            const docScore = r.description ? 5 : 0;
            const score = Math.max(0, Math.min(100, Math.round(recencyScore + resolveScore - openPenalty + satScore + docScore)));
            let badge = '🟢';
            if (score < 70)
                badge = '🟡';
            if (score < 40)
                badge = '🔴';
            return { name: r.name, score, badge, daysSincePush: Math.round(daysSincePush), open, done, sats: satCount };
        }).sort((a, b) => b.score - a.score);
        const lines = scored.map(s => `${s.badge} **${s.name}** ${R.bar(s.score, 100, 10)} ${s.score}/100 · ${R.meta(`push ${s.daysSincePush}j`, `open ${s.open}`, `done ${s.done}`, `sats ${s.sats}`)}`);
        return R.ok(R.blocks(R.h1('Health repos', '🩺'), lines.join('\n'), R.meta('recency(30) + résolution(25) − openPenalty + satellites(20) + doc(5)')));
    });
    // ── compare_repos ───────────────────────────────────────────
    defineTool(server, 'compare_repos', {
        title: 'Comparer 2 repos',
        description: 'Side-by-side : language, stars, age, topics, satellites, improvements, tests, CI.',
        inputSchema: { a: z.string(), b: z.string() },
    }, async (args) => {
        const data = await loadData();
        const A = data.repos.find(r => r.name.toLowerCase() === args.a.toLowerCase());
        const B = data.repos.find(r => r.name.toLowerCase() === args.b.toLowerCase());
        if (!A || !B)
            return R.fail(`Repo introuvable : ${!A ? args.a : args.b}`);
        const sats = await cachedSatellites();
        const imp = await cachedImprovements();
        const now = Date.now();
        const ageD = (r) => Math.floor((now - new Date(r.last_pushed).getTime()) / 86400000);
        const impFor = (r) => imp.filter(i => i.repo === r.name);
        const impA = impFor(A), impB = impFor(B);
        const noteA = await readNote(A.note_path);
        const noteB = await readNote(B.note_path);
        const hasTests = (n) => n && /test|spec|jest|mocha|vitest|pytest|cargo test/i.test(n) ? '✓' : '✗';
        const hasCI = (n) => n && /\.github\/workflows|gitlab-ci|circleci|jenkins/i.test(n) ? '✓' : '✗';
        return R.ok(R.blocks(R.h1(`${A.name} vs ${B.name}`, '🆚'), R.table(['Dimension', A.name, B.name], [
            ['Language', A.language ?? '?', B.language ?? '?'],
            ['⭐ Stars', A.stars, B.stars],
            ['Age push (j)', ageD(A), ageD(B)],
            ['Topics', A.topics.slice(0, 3).join(',') || '∅', B.topics.slice(0, 3).join(',') || '∅'],
            ['Sats', sats.filter(s => s.repo === A.name).length, sats.filter(s => s.repo === B.name).length],
            ['Open imp.', impA.filter(i => !i.done).length, impB.filter(i => !i.done).length],
            ['Done imp.', impA.filter(i => i.done).length, impB.filter(i => i.done).length],
            ['Tests', hasTests(noteA), hasTests(noteB)],
            ['CI', hasCI(noteA), hasCI(noteB)],
        ])));
    });
    // ── find_similar_repos ──────────────────────────────────────
    defineTool(server, 'find_similar_repos', {
        title: 'Find repos similar to a given one',
        description: 'Repos sharing language or topics.',
        inputSchema: { name: z.string(), limit: z.number().int().min(1).max(10).optional() },
    }, async (args) => {
        const { repo: target } = await resolveRepo(args.name);
        const data = await loadData();
        const targetTopics = new Set(target.topics);
        const scored = data.repos
            .filter(r => r.id !== target.id)
            .map(r => {
            let score = 0;
            if (r.language && r.language === target.language)
                score += 3;
            r.topics.forEach(t => { if (targetTopics.has(t))
                score += 2; });
            return { r, score };
        })
            .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, args.limit ?? 5);
        if (scored.length === 0)
            return R.ok(`Aucun repo similaire à "${args.name}".`);
        const lines = scored.map(({ r, score }) => {
            const shared = r.topics.filter(t => targetTopics.has(t));
            return `**${r.name}** ${R.meta(`score ${score}`, r.language ?? '?', shared.length && `shared: ${shared.join(',')}`)}`;
        });
        return R.ok(R.blocks(R.h2(`Repos similaires à ${target.name}`), R.bullets(lines)));
    });
    // ── cross_repo_insights ─────────────────────────────────────
    defineTool(server, 'cross_repo_insights', {
        title: 'Patterns transverses détectés',
        description: 'Repos sans satellites, stagnants, backlog testing, sécurité ouverte, satellites lourds. Pour planifier des sprints de fond.',
    }, async () => {
        const data = await loadData();
        const sats = await cachedSatellites();
        const allImp = await cachedImprovements();
        const now = Date.now();
        const noSats = data.repos.filter(r => !sats.find(s => s.repo === r.name));
        const stagnant = data.repos.filter(r => (now - new Date(r.last_pushed).getTime()) > 60 * 86400000);
        const noTestsSet = [...new Set(allImp.filter(i => i.category === 'testing' && !i.done).map(i => i.repo))];
        const securityOpen = allImp.filter(i => i.category === 'security' && !i.done);
        const bigSats = sats.filter(s => s.size > 20000).map(s => `${s.repo}/${path.basename(s.path)} (${(s.size / 1024).toFixed(0)}KB)`);
        const sections = [];
        if (noSats.length)
            sections.push(R.blocks(R.h2(`Repos sans satellites (${noSats.length})`, '🌑'), R.bullets(noSats.map(r => r.name))));
        if (stagnant.length)
            sections.push(R.blocks(R.h2('Stagnants (>60j)', '💤'), R.bullets(stagnant.map(r => r.name))));
        if (noTestsSet.length)
            sections.push(R.blocks(R.h2('Backlog testing ouvert', '🧪'), R.bullets(noTestsSet)));
        if (securityOpen.length)
            sections.push(R.blocks(R.h2(`Sécurité ouverte (${securityOpen.length})`, '🔐'), R.bullets(securityOpen.map(i => `**${i.repo}** · ${i.title}`))));
        if (bigSats.length)
            sections.push(R.blocks(R.h2('Satellites lourds (>20KB)', '🐘'), R.bullets(bigSats)));
        if (sections.length === 0)
            return R.ok('✓ Aucun pattern préoccupant détecté.');
        return R.ok(R.blocks(R.h1('Insights transverses', '🔭'), sections.join('\n\n')));
    });
};
