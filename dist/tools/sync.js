import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs/promises';
import { defineTool, gbCall } from '../registry.js';
import { VAULT_PATH, readNote, writeNote, readJson, writeJson } from '../core/vault.js';
import { HANDOFF_PATH } from '../core/config.js';
import { nowIso } from '../core/cache.js';
import { logEvent } from '../core/events.js';
import { gitExec } from '../core/git.js';
import * as R from '../render/index.js';
export const registerSyncTools = (server) => {
    // ── session_handoff : the thread pointer between sessions ───
    defineTool(server, 'session_handoff', {
        title: 'Sauver/restaurer l\'état de session',
        description: 'Sans args = lit le dernier handoff. Avec `save` = écrit le fil pour la prochaine session.',
        inputSchema: {
            save: z.object({
                context: z.string().describe('Sur quoi on bossait'),
                next: z.string().describe('Prochaine étape concrète'),
                repo: z.string().optional(),
            }).optional(),
        },
    }, async (args) => {
        if (args.save) {
            await writeJson(HANDOFF_PATH, { ...args.save, saved_at: nowIso() });
            return R.ok('✓ Handoff sauvegardé pour la prochaine session.');
        }
        const prev = await readJson(HANDOFF_PATH, null);
        if (!prev)
            return R.ok('∅ Aucun handoff précédent.');
        const ageH = Math.round((Date.now() - new Date(prev.saved_at).getTime()) / 3600000);
        return R.ok(R.blocks(R.h1(`Reprise (il y a ${ageH}h)`, '🔁'), R.bullets([`**Repo** : ${prev.repo ?? '—'}`, `**Contexte** : ${prev.context}`, `**Next** : ${prev.next}`]), R.meta('Pour effacer : session_handoff avec save vide')));
    });
    // ── gb_session_ingest : digest events.jsonl → satellites ────
    defineTool(server, 'gb_session_ingest', {
        title: '🍽️ Digère le session log en satellite notes + décisions',
        description: 'Lit _brain/events.jsonl (hooks Claude Code), regroupe par session, matérialise une note par session ≥3 fichiers. Idempotent.',
        inputSchema: {
            since_hours: z.number().int().min(1).max(168).optional(),
            dry_run: z.boolean().optional(),
        },
    }, async (args) => {
        const since = args.since_hours ?? 24;
        const dry = args.dry_run ?? false;
        const eventsPath = path.join(VAULT_PATH, 'GalacticBrain', '_brain', 'events.jsonl');
        let lines = [];
        try {
            lines = (await fs.readFile(eventsPath, 'utf8')).split('\n').filter(Boolean);
        }
        catch {
            return R.ok('_(aucun events.jsonl — hooks Claude Code peut-être inactifs)_');
        }
        const markerPath = path.join(VAULT_PATH, 'GalacticBrain', '_brain', 'last_ingest.json');
        let lastIngestT = 0;
        try {
            lastIngestT = JSON.parse(await fs.readFile(markerPath, 'utf8')).t || 0;
        }
        catch { /* first run */ }
        const cutoff = Math.max(lastIngestT, Date.now() - since * 3600 * 1000);
        const events = lines.map(l => { try {
            return JSON.parse(l);
        }
        catch {
            return null;
        } }).filter((e) => e && e.t > cutoff);
        const sessions = {};
        for (const e of events) {
            const sid = e.session || 'unknown';
            sessions[sid] ??= { events: [], start: e.t, end: e.t, files: new Set(), tools: {} };
            const s = sessions[sid];
            s.events.push(e);
            s.start = Math.min(s.start, e.t);
            s.end = Math.max(s.end, e.t);
            if (e.type === 'file_change' && e.path)
                s.files.add(e.path);
            if (e.tool)
                s.tools[e.tool] = (s.tools[e.tool] || 0) + 1;
        }
        const created = { satellites: [], decisions: [] };
        for (const [sid, s] of Object.entries(sessions)) {
            const filesArr = [...s.files];
            if (filesArr.length < 3)
                continue;
            const counts = {};
            for (const f of filesArr) {
                const parts = f.replace(/\\/g, '/').split('/');
                const idx = parts.findIndex(p => p === 'www' || p === 'GitHub' || p === 'Downloads');
                const repoName = idx >= 0 && parts[idx + 1] ? parts[idx + 1] : null;
                if (repoName)
                    counts[repoName] = (counts[repoName] || 0) + 1;
            }
            const repoGuess = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 'misc';
            const dateStr = new Date(s.start).toISOString().slice(0, 10);
            const duration = Math.round((s.end - s.start) / 60000);
            const notePath = `GalacticBrain/_claude/${repoGuess}/${dateStr}-session-auto-${sid.slice(0, 8)}.md`;
            const body = `---\nparent_repo: ${repoGuess}\nkind: session\ncreated: "${new Date(s.start).toISOString()}"\n` +
                `ended: "${new Date(s.end).toISOString()}"\nsession_id: "${sid}"\nauto: true\n` +
                `tags: ["claude", "session", "auto", "repo/${repoGuess}"]\n---\n\n` +
                `# Session ${dateStr} — ${repoGuess} (${duration} min)\n\n` +
                `**Tool calls** : ${s.events.length} · **Fichiers** : ${filesArr.length}\n\n` +
                `## Fichiers\n${filesArr.slice(0, 20).map(f => `- \`${f.replace(/\\/g, '/')}\``).join('\n')}${filesArr.length > 20 ? `\n_(+${filesArr.length - 20} autres)_` : ''}\n\n` +
                `## Tools utilisés\n${Object.entries(s.tools).sort((a, b) => b[1] - a[1]).map(([t, n]) => `- ${t} ×${n}`).join('\n')}\n\n` +
                `_Note auto-générée par \`gb_session_ingest\`._\n`;
            created.satellites.push({ path: notePath, files: filesArr.length });
            if (!dry) {
                try {
                    await writeNote(notePath, body);
                }
                catch { /* skip */ }
            }
            if (s.events.length >= 10 || filesArr.length >= 5) {
                const decText = `Session auto ${dateStr} sur ${repoGuess} : ${filesArr.length} fichiers, ${s.events.length} actions, ${duration} min`;
                created.decisions.push(decText);
                if (!dry) {
                    try {
                        const decPath = 'GalacticBrain/_decisions.jsonl';
                        const existing = (await readNote(decPath)) || '';
                        await writeNote(decPath, existing + JSON.stringify({ timestamp: s.end, text: decText, auto: true, session_id: sid, repo: repoGuess }) + '\n');
                    }
                    catch { /* skip */ }
                }
            }
        }
        if (!dry) {
            try {
                await fs.mkdir(path.dirname(markerPath), { recursive: true });
                await fs.writeFile(markerPath, JSON.stringify({ t: Date.now(), processed_events: events.length }), 'utf8');
            }
            catch { /* skip */ }
        }
        logEvent('gb_session_ingest', { since_hours: since, events_processed: events.length, sessions: Object.keys(sessions).length, satellites_created: created.satellites.length, dry });
        return R.ok(R.blocks(R.h1(`Ingest${dry ? ' (dry-run)' : ''}`, '🍽️'), R.bullets([
            `Events analysés : **${events.length}** sur ${since}h`,
            `Sessions distinctes : **${Object.keys(sessions).length}**`,
            `Satellites créés : **${created.satellites.length}**`,
            `Décisions créées : **${created.decisions.length}**`,
        ]), created.satellites.length ? R.blocks(R.h2('Satellites'), R.bullets(created.satellites.map(s => `\`${s.path}\` (${s.files} fichiers)`))) : ''));
    });
    // ── gb_push ─────────────────────────────────────────────────
    defineTool(server, 'gb_push', {
        title: '📤 git push du vault GalacticBrain/',
        description: 'Stage + commit (message auto) + push. No-op si le vault est clean.',
        inputSchema: { message: z.string().optional() },
    }, async (args) => {
        const status = await gitExec('git', ['status', '--porcelain']);
        if (status.code !== 0)
            return R.fail(`git status: ${status.err}`);
        if (!status.out.trim())
            return R.ok('✓ no-op (vault clean)');
        const nbFiles = status.out.split('\n').length;
        const msg = args.message || `gb_push ${new Date().toISOString().slice(0, 16).replace('T', ' ')} · ${nbFiles} file(s)`;
        const add = await gitExec('git', ['add', '-A']);
        if (add.code !== 0)
            return R.fail(`git add: ${add.err}`);
        const commit = await gitExec('git', ['commit', '-m', msg]);
        if (commit.code !== 0)
            return R.fail(`git commit: ${commit.err}`);
        const remote = await gitExec('git', ['remote']);
        if (!remote.out.trim())
            return R.ok(`✓ commit OK (${nbFiles} fichiers), pas de remote — push skip.`);
        const push = await gitExec('git', ['push']);
        if (push.code !== 0)
            return R.ok(`⚠️ commit OK mais push échoué :\n${push.err}`);
        logEvent('gb_push', { nb_files: nbFiles, msg });
        return R.ok(`✓ Push OK — ${nbFiles} fichier(s)\n\`${msg}\``);
    });
    // ── gb_pull ─────────────────────────────────────────────────
    defineTool(server, 'gb_pull', {
        title: '📥 git pull du vault',
        description: 'Récupère les changements distants (multi-machine). À appeler en début de session si tu as bossé ailleurs.',
    }, async () => {
        const remote = await gitExec('git', ['remote']);
        if (!remote.out.trim())
            return R.fail('Pas de remote configuré.');
        const pull = await gitExec('git', ['pull', '--ff-only']);
        if (pull.code !== 0)
            return R.ok(`⚠️ pull échoué (peut-être conflit) :\n${pull.err}`);
        logEvent('gb_pull', {});
        return R.ok(`✓ Pull OK\n${pull.out || '_(déjà à jour)_'}`);
    });
    // ── gb_sync : ingest + push ─────────────────────────────────
    defineTool(server, 'gb_sync', {
        title: '🔁 Sync complet : ingest + push',
        description: 'Enchaîne gb_session_ingest puis gb_push. À appeler en fin de journée.',
    }, async () => {
        const ingestR = await gbCall('gb_session_ingest', {});
        const pushR = await gbCall('gb_push', {});
        return R.ok(R.blocks(R.h1('Sync complet', '🔁'), R.blocks(R.h2('1. Ingest'), ingestR.text || ingestR.error || '_(vide)_'), R.blocks(R.h2('2. Push'), pushR.text || pushR.error || '_(vide)_')));
    });
};
