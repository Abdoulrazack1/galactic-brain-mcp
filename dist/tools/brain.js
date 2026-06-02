import { z } from 'zod';
import { defineTool, gbCall } from '../registry.js';
import { loadData, readJson } from '../core/vault.js';
import { GOALS_PATH, HANDOFF_PATH, DECISIONS_PATH } from '../core/config.js';
import { tokenize, escapeMd, capTokens, compact } from '../core/markdown.js';
import { todayDate } from '../core/cache.js';
import { readEvents, hourLabel, logEvent } from '../core/events.js';
import { cachedImprovements, PRIORITY_WEIGHT, CATEGORY_WEIGHT, EFFORT_HOURS } from '../core/improvements.js';
import { cachedSatellites } from '../core/satellites.js';
import { reason, deepReason } from '../core/reasoning.js';
import * as R from '../render/index.js';
/** Pull the first N non-empty lines of a rendered tool output. */
const extractLines = (text, max = 8) => !text ? [] : text.split('\n').filter(l => l.trim()).slice(0, max);
// NOTE (parité monolithe — bugs latents préservés, à corriger en Phase 3) :
//  • readJson(DECISIONS_PATH) sur un .jsonl échoue → sections "décisions" vides.
//  • brain_now : le vocabulaire d'effort (xs/s/m/l/xl) ≠ celui des improvements
//    (<1h/1-4h/…) → fallback 90min systématique.
export const registerBrainTools = (server) => {
    // ── brain_brief : situation report ──────────────────────────
    defineTool(server, 'brain_brief', {
        title: '🛰️ Briefing proactif (situation report)',
        description: "Rapport de situation : commits récents, deadlines, anomalies, threads stalled, top action. Première action de la journée ou reprise après pause.",
        inputSchema: {
            depth: z.enum(['quick', 'full', 'deep']).optional(),
            days: z.number().int().min(1).max(30).optional(),
        },
    }, async (args) => {
        const depth = args.depth ?? 'full';
        const days = args.days ?? 3;
        const { greet, energy, emoji } = hourLabel();
        const [data, sats, imp, goals, handoff, events] = await Promise.all([
            loadData(), cachedSatellites(), cachedImprovements(),
            readJson(GOALS_PATH, []), readJson(HANDOFF_PATH, null), readEvents({ since_days: days }),
        ]);
        const now = Date.now();
        const since = handoff ? new Date(handoff.saved_at).getTime() : now - days * 86400000;
        const newCommits = data.repos.filter(r => new Date(r.last_pushed).getTime() > since);
        const newSats = sats.filter(s => s.mtime > since);
        const open = imp.filter(i => !i.done);
        const crit = open.filter(i => i.priority === 'critical');
        const high = open.filter(i => i.priority === 'high');
        const urgent = goals.filter((g) => !g.done && g.deadline)
            .map((g) => ({ ...g, days: Math.round((new Date(g.deadline).getTime() - now) / 86400000) }))
            .filter((g) => g.days <= 7).sort((a, b) => a.days - b.days);
        const stalled = data.repos
            .map(r => ({ name: r.name, age: Math.round((now - new Date(r.last_pushed).getTime()) / 86400000) }))
            .filter(r => r.age > 21 && open.some(i => i.repo === r.name)).sort((a, b) => b.age - a.age).slice(0, 3);
        const hot = data.repos
            .filter(r => now - new Date(r.last_pushed).getTime() < 7 * 86400000)
            .map(r => ({ name: r.name, openCount: open.filter(i => i.repo === r.name).length }))
            .filter(r => r.openCount > 0).sort((a, b) => b.openCount - a.openCount).slice(0, 3);
        const intentScore = {};
        for (const r of data.repos) {
            const age = now - new Date(r.last_pushed).getTime();
            if (age < 7 * 86400000)
                intentScore[r.name] = 1 - age / (7 * 86400000);
        }
        const topActions = open.map(i => ({
            ...i,
            score: ((PRIORITY_WEIGHT[i.priority] ?? 1) * (CATEGORY_WEIGHT[i.category] ?? 1) / (EFFORT_HOURS[i.effort] ?? 8)) * (1 + (intentScore[i.repo] ?? 0)),
        })).sort((a, b) => b.score - a.score).slice(0, 3);
        const lines = [`# ${emoji} ${greet} — Galactic Brain · ${todayDate()}`, ''];
        lines.push(handoff
            ? `Tu reprends après **${handoff.context || 'ta dernière session'}**. La piste laissée : *${handoff.next || 'rien noté'}*.`
            : `Pas de handoff précédent — j'assume un démarrage à froid.`, '');
        lines.push(`## 🌍 État`);
        const stateBits = [];
        if (newCommits.length)
            stateBits.push(`**${newCommits.length} commit${newCommits.length > 1 ? 's' : ''}** sur ${new Set(newCommits.map(c => c.name)).size} repo${newCommits.length > 1 ? 's' : ''}`);
        if (newSats.length)
            stateBits.push(`**${newSats.length} note${newSats.length > 1 ? 's' : ''}** ajoutée${newSats.length > 1 ? 's' : ''}`);
        stateBits.push(`**${open.length}** improvements ouverts (${crit.length} critical · ${high.length} high)`);
        lines.push(stateBits.join(' · '));
        if (newCommits.length && depth !== 'quick')
            lines.push(`_Actifs : ${newCommits.slice(0, 3).map(r => r.name).join(', ')}${newCommits.length > 3 ? '…' : ''}_`);
        lines.push('');
        if (urgent.length || crit.length) {
            lines.push(`## ⏰ Urgences`);
            for (const g of urgent.slice(0, 3)) {
                const tag = g.days < 0 ? `⚠️ J+${-g.days} retard` : g.days === 0 ? '🔥 aujourd\'hui' : `J-${g.days}`;
                lines.push(`- ${tag} · ${g.title}`);
            }
            if (crit.length && depth !== 'quick')
                lines.push(`- 🚨 ${crit.length} critical en backlog${crit[0] ? ` (ex: "${escapeMd(crit[0].title).slice(0, 60)}")` : ''}`);
            lines.push('');
        }
        if (topActions.length) {
            lines.push(`## 🎯 Action prioritaire`);
            const t = topActions[0];
            lines.push(`**[${t.repo}]** ${t.title}`, `_${t.priority}/${t.category || '?'} · effort ${t.effort || '?'} · score ${t.score.toFixed(2)}_`);
            if (depth === 'deep' && topActions.length > 1) {
                lines.push(``, `_Suivantes :_`);
                for (const t2 of topActions.slice(1))
                    lines.push(`- [${t2.repo}] ${escapeMd(t2.title).slice(0, 70)} _(${t2.score.toFixed(2)})_`);
            }
            lines.push('');
        }
        if ((hot.length || stalled.length) && depth !== 'quick') {
            lines.push(`## 📊 Momentum`);
            if (hot.length)
                lines.push(`🔥 **Chaud** : ${hot.map(h => `${h.name} (${h.openCount} todo)`).join(' · ')}`);
            if (stalled.length)
                lines.push(`❄️ **Stalled** : ${stalled.map(s => `${s.name} (${s.age}j)`).join(' · ')}`);
            lines.push('');
        }
        const closer = [];
        if (urgent.length && urgent[0].days <= 1)
            closer.push(`Je commencerais par **${urgent[0].title}** (${urgent[0].days <= 0 ? 'en retard' : 'aujourd\'hui'}).`);
        else if (topActions.length)
            closer.push(`Je commencerais par **${topActions[0].title}** (${topActions[0].repo}).`);
        if (energy === 'high')
            closer.push(`Énergie haute — bon créneau pour les tâches deep.`);
        else if (energy === 'low')
            closer.push(`Énergie basse — privilégie les tâches courtes ou la revue.`);
        if (closer.length)
            lines.push(`---`, `> ${closer.join(' ')}`);
        logEvent('brain_brief', { depth, days, urgent: urgent.length, crit: crit.length });
        return R.ok(lines.join('\n'));
    });
    // ── brain_now : que faire maintenant ────────────────────────
    defineTool(server, 'brain_now', {
        title: '⚡ Que faire maintenant (multi-facteur)',
        description: "Recommande quoi faire dans le créneau. Énergie × priorité × momentum × deadline / effort. 3 candidats classés. Absorbe prioritize/next_action/recommend.",
        inputSchema: { minutes: z.number().int().min(5).max(480).optional() },
    }, async (args) => {
        const minutes = args.minutes ?? 60;
        const { energy, greet } = hourLabel();
        const [data, imp, goals] = await Promise.all([
            loadData(), cachedImprovements(), readJson(GOALS_PATH, []),
        ]);
        const now = Date.now();
        const open = imp.filter(i => !i.done);
        const effortMin = { xs: 15, s: 30, m: 90, l: 240, xl: 480 };
        const repoMomentum = {};
        for (const r of data.repos) {
            const age = (now - new Date(r.last_pushed).getTime()) / 86400000;
            repoMomentum[r.name] = age < 1 ? 2 : age < 3 ? 1.5 : age < 7 ? 1 : age < 21 ? 0.5 : 0.2;
        }
        const deadlinePressure = {};
        for (const g of goals) {
            if (g.done || !g.deadline || !g.repo)
                continue;
            const d = (new Date(g.deadline).getTime() - now) / 86400000;
            deadlinePressure[g.repo] = Math.max(deadlinePressure[g.repo] || 0, d <= 0 ? 3 : d <= 2 ? 2.5 : d <= 7 ? 1.5 : 1);
        }
        const fits = open.filter(i => (effortMin[i.effort] || 90) <= minutes * 1.3);
        const energyMap = (energy === 'high'
            ? { critical: 1.3, high: 1.1, medium: 1, low: 0.8 }
            : { critical: 1.2, high: 1, medium: 0.9, low: 1.1 });
        const scored = fits.map(i => {
            const m = repoMomentum[i.repo] ?? 0.5;
            const dp = deadlinePressure[i.repo] ?? 1;
            const eff = effortMin[i.effort] || 90;
            const score = ((PRIORITY_WEIGHT[i.priority] ?? 1) * (CATEGORY_WEIGHT[i.category] ?? 1) * m * dp * (energyMap[i.priority] ?? 1) * (eff <= minutes ? 1.2 : 0.8)) / Math.sqrt(eff);
            return { ...i, score, effortEst: eff, momentum: m, deadlinePressure: dp };
        }).sort((a, b) => b.score - a.score).slice(0, 3);
        if (!scored.length) {
            return R.ok(`# ⚡ ${greet} — créneau ${minutes}min\n\n_Aucun improvement ne rentre (energy: ${energy}). Propose un créneau plus long, ou \`quick_note\`._`);
        }
        const parts = [`# ⚡ Maintenant — ${minutes}min, énergie ${energy}`, ''];
        for (let i = 0; i < scored.length; i++) {
            const s = scored[i];
            parts.push(`## ${R.RANK_ICON[i]} **[${s.repo}]** ${escapeMd(s.title)}`);
            parts.push(`_${s.priority} · ${s.category || '?'} · ~${s.effortEst}min · score ${s.score.toFixed(2)}_`);
            const why = [];
            if (s.momentum >= 1.5)
                why.push(`repo chaud (${s.momentum.toFixed(1)}×)`);
            else if (s.momentum < 0.5)
                why.push(`repo froid — risque de perte de contexte`);
            if (s.deadlinePressure >= 2)
                why.push(`deadline proche (${s.deadlinePressure.toFixed(1)}×)`);
            if (s.priority === 'critical')
                why.push(`critical`);
            if (why.length)
                parts.push(`→ ${why.join(' · ')}`);
            parts.push('');
        }
        parts.push(`---`);
        if (energy === 'high')
            parts.push(`> Énergie haute — attaque le #1 sans hésiter.`);
        else if (energy === 'low')
            parts.push(`> Énergie basse — si #1 est trop costaud, fais le #2 ou #3.`);
        logEvent('brain_now', { minutes, energy, top: scored[0]?.title?.slice(0, 60) });
        return R.ok(parts.join('\n'));
    });
    // ── brain_pack : context bundle ─────────────────────────────
    defineTool(server, 'brain_pack', {
        title: '📦 Context pack pour un sujet/repo',
        description: "Bundle dense : notes, décisions, improvements ouverts, hits BM25, warnings. Absorbe compose_brief/brain_explain.",
        inputSchema: { topic: z.string(), budget: z.number().int().min(400).max(3000).optional() },
    }, async (args) => {
        const topic = args.topic.trim();
        const budget = args.budget ?? 1200;
        const data = await loadData();
        const repo = data.repos.find(r => r.name.toLowerCase() === topic.toLowerCase());
        const [searchR, sats, imp, decisions] = await Promise.all([
            gbCall('search_brain', { query: topic, limit: 6 }),
            cachedSatellites(), cachedImprovements(), readJson(DECISIONS_PATH, []),
        ]);
        const tk = new Set(tokenize(topic).map(t => t.toLowerCase()));
        const matchSat = sats.filter(s => {
            const hay = (s.fm.title + ' ' + (Array.isArray(s.fm.tags) ? s.fm.tags.join(' ') : '') + ' ' + (s.repo || '')).toLowerCase();
            return [...tk].some(t => hay.includes(t));
        }).slice(0, 5);
        const relevantImp = imp.filter(i => !i.done && (repo ? i.repo === repo.name : [...tk].some(t => (i.title || '').toLowerCase().includes(t))))
            .sort((a, b) => (PRIORITY_WEIGHT[b.priority] ?? 1) - (PRIORITY_WEIGHT[a.priority] ?? 1)).slice(0, 6);
        const relevantDec = (Array.isArray(decisions) ? decisions : [])
            .filter((d) => [...tk].some(tok => (d.text || d.content || '').toLowerCase().includes(tok)))
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 3);
        const parts = [`# 📦 Pack · ${escapeMd(topic)}`, ''];
        if (repo) {
            const age = Math.round((Date.now() - new Date(repo.last_pushed).getTime()) / 86400000);
            parts.push(`**Repo** : \`${repo.name}\` · push J-${age} · ${repo.language || '?'} · ⭐${repo.stars}`);
            if (repo.description)
                parts.push(`_${repo.description}_`);
            parts.push('');
        }
        if (relevantImp.length) {
            parts.push(`## 🔧 Open (${relevantImp.length})`);
            for (const i of relevantImp)
                parts.push(`- **[${i.priority}]** ${escapeMd(i.title).slice(0, 100)}${i.repo && !repo ? ` _(${i.repo})_` : ''}`);
            parts.push('');
        }
        if (relevantDec.length) {
            parts.push(`## 📜 Décisions passées`);
            for (const d of relevantDec)
                parts.push(`- _${d.timestamp ? new Date(d.timestamp).toLocaleDateString('fr-FR') : '?'}_ — ${escapeMd(d.text || d.content || '').slice(0, 130)}`);
            parts.push('');
        }
        if (matchSat.length) {
            parts.push(`## 🛰️ Notes liées`);
            for (const s of matchSat)
                parts.push(`- [[${s.path}]] ${s.fm.title ? `— ${escapeMd(s.fm.title).slice(0, 80)}` : ''}`);
            parts.push('');
        }
        if (searchR.text && !searchR.error) {
            parts.push(`## 🔍 Hits BM25`);
            parts.push(capTokens(compact(searchR.text), Math.max(300, budget - 600)));
            parts.push('');
        }
        const warnings = [];
        if (repo) {
            const age = (Date.now() - new Date(repo.last_pushed).getTime()) / 86400000;
            if (age > 30)
                warnings.push(`Repo froid depuis ${Math.round(age)}j — contexte potentiellement perdu.`);
        }
        if (relevantImp.filter(i => i.priority === 'critical').length >= 2)
            warnings.push(`≥2 critical en attente — risque de blocage.`);
        if (warnings.length) {
            parts.push(`## ⚠️ Warnings`);
            for (const w of warnings)
                parts.push(`- ${w}`);
        }
        logEvent('brain_pack', { topic: topic.slice(0, 60), budget, repo: repo?.name });
        return R.ok(parts.join('\n'));
    });
    // ── brain_foresee : 7-day foresight ─────────────────────────
    defineTool(server, 'brain_foresee', {
        title: '🔮 Anticiper les N prochains jours',
        description: "Deadlines qui slippent, threads qui meurent, contexte qui se perd, décisions overdue. Absorbe anomaly/deadlines.",
        inputSchema: { horizon_days: z.number().int().min(1).max(30).optional() },
    }, async (args) => {
        const H = args.horizon_days ?? 7;
        const [data, imp, goals, sats] = await Promise.all([
            loadData(), cachedImprovements(), readJson(GOALS_PATH, []), cachedSatellites(),
        ]);
        const now = Date.now();
        const atRisk = goals.filter((g) => !g.done && g.deadline).map((g) => {
            const d = (new Date(g.deadline).getTime() - now) / 86400000;
            const r = g.repo ? data.repos.find(x => x.name === g.repo) : null;
            const repoAge = r ? (now - new Date(r.last_pushed).getTime()) / 86400000 : (g.repo ? 999 : null);
            return { ...g, daysLeft: Math.round(d), repoAge };
        }).filter((g) => g.daysLeft <= H && g.daysLeft >= -2).map((g) => {
            let riskScore = g.daysLeft <= 1 ? 3 : g.daysLeft <= 3 ? 2 : 1;
            if (g.repoAge !== null && g.repoAge > 14)
                riskScore += 2;
            if (g.repoAge !== null && g.repoAge > 7)
                riskScore += 1;
            return { ...g, riskScore };
        }).sort((a, b) => b.riskScore - a.riskScore);
        const dying = data.repos.map(r => ({
            name: r.name, age: Math.round((now - new Date(r.last_pushed).getTime()) / 86400000),
            open: imp.filter(i => !i.done && i.repo === r.name).length,
        })).filter(r => r.age >= 21 && r.age <= 60 && r.open > 0).sort((a, b) => b.open - a.open).slice(0, 5);
        const hotRepos = new Set(data.repos.filter(r => (now - new Date(r.last_pushed).getTime()) < 14 * 86400000).map(r => r.name));
        const lostCtx = sats.filter(s => s.repo && hotRepos.has(s.repo) && (now - s.mtime) > 30 * 86400000).slice(0, 3);
        const overdueDec = imp.filter(i => !i.done && i.priority === 'critical' && i.created && (now - new Date(i.created).getTime()) > 7 * 86400000).slice(0, 3);
        const parts = [`# 🔮 Foresight — horizon ${H}j`, ''];
        if (atRisk.length) {
            parts.push(`## ⏰ Deadlines à risque (${atRisk.length})`);
            for (const g of atRisk)
                parts.push(`- 🔥${g.riskScore} · ${g.daysLeft < 0 ? `J+${-g.daysLeft} retard` : `J-${g.daysLeft}`} · **${escapeMd(g.title)}**${g.repoAge !== null && g.repoAge > 14 ? ` · repo froid (${Math.round(g.repoAge)}j)` : ''}`);
            parts.push('');
        }
        if (dying.length) {
            parts.push(`## 💀 Threads qui meurent`, `_Repos ≥21j sans push, mais avec todo ouverts._`);
            for (const d of dying)
                parts.push(`- **${d.name}** : ${d.age}j sans commit, ${d.open} open`);
            parts.push('');
        }
        if (lostCtx.length) {
            parts.push(`## 🌫️ Contexte qui se perd`, `_Notes pas rouvertes depuis 30j sur des repos actifs._`);
            for (const s of lostCtx)
                parts.push(`- [[${s.path}]] _(${s.repo})_`);
            parts.push('');
        }
        if (overdueDec.length) {
            parts.push(`## ⌛ Décisions overdue`);
            for (const i of overdueDec)
                parts.push(`- [${i.repo}] ${escapeMd(i.title).slice(0, 100)} _(${Math.round((now - new Date(i.created).getTime()) / 86400000)}j en backlog)_`);
            parts.push('');
        }
        if (!atRisk.length && !dying.length && !lostCtx.length && !overdueDec.length) {
            parts.push(`✨ _Aucun signal d'alerte sur les ${H} prochains jours. La voie est dégagée._`);
        }
        else {
            parts.push(`---`);
            if (atRisk[0])
                parts.push(`> Priorité : **${atRisk[0].title}** (${atRisk[0].daysLeft <= 0 ? 'en retard' : `J-${atRisk[0].daysLeft}`}).`);
            else if (dying[0])
                parts.push(`> Réveille **${dying[0].name}** avant qu'il devienne intouchable.`);
        }
        logEvent('brain_foresee', { horizon: H, atRisk: atRisk.length, dying: dying.length });
        return R.ok(parts.join('\n'));
    });
    // ── brain_chain : sequential reasoning ──────────────────────
    defineTool(server, 'brain_chain', {
        title: '🔗 Raisonnement séquentiel multi-étapes',
        description: "Décompose une question complexe : grounding → contexte → analyse → synthèse. Absorbe reason/deep_reason/understand/intent/orchestrate.",
        inputSchema: { question: z.string(), max_steps: z.number().int().min(2).max(5).optional() },
    }, async (args) => {
        const Q = args.question.trim();
        const maxSteps = args.max_steps ?? 3;
        const data = await loadData();
        const lower = Q.toLowerCase();
        const steps = [];
        steps.push({ kind: 'ground', tool: 'search_brain', label: 'Grounding mémoire', run: async () => (await gbCall('search_brain', { query: Q, limit: 5 })).text });
        const repoMention = data.repos.find(r => lower.includes(r.name.toLowerCase()));
        if (repoMention)
            steps.push({ kind: 'context', tool: 'get_repo_summary', label: `Contexte ${repoMention.name}`, run: async () => (await gbCall('get_repo_summary', { name: repoMention.name })).text });
        if (/contradiction|conflit|incoh/.test(lower))
            steps.push({ kind: 'analyze', tool: 'contradiction_check', label: 'Contradictions', run: async () => (await gbCall('contradiction_check', { concept: Q })).text });
        else if (/dois-je|devrais-je|choix|opter|décide/.test(lower))
            steps.push({ kind: 'analyze', tool: 'brain_advise', label: 'Recommandation', run: async () => (await gbCall('brain_advise', { decision: Q })).text });
        else
            steps.push({ kind: 'analyze', tool: 'deep_reason', label: 'Raisonnement profond', run: () => deepReason(Q, 'medium') });
        const planSteps = steps.slice(0, maxSteps);
        const trace = [];
        let accumulator = '';
        for (let i = 0; i < planSteps.length; i++) {
            const s = planSteps[i];
            const text = capTokens(compact(await s.run().catch(e => `❌ ${e.message}`)), 500);
            trace.push({ step: i + 1, label: s.label, tool: s.tool, output: text });
            accumulator += `\n\n[${s.label}]\n${text}`;
        }
        const synth = await reason(`Synthétise une réponse claire à : "${Q}"\n\nÉvidences :${accumulator.slice(0, 1500)}`);
        const parts = [`# 🔗 Chain reasoning · "${escapeMd(Q).slice(0, 80)}"`, ''];
        for (const t of trace) {
            parts.push(`## ${t.step}. ${t.label} _(\`${t.tool}\`)_`, t.output, '');
        }
        parts.push(`## ✨ Synthèse`, capTokens(compact(synth), 700));
        logEvent('brain_chain', { q: Q.slice(0, 80), steps: trace.length });
        return R.ok(parts.join('\n'));
    });
    // ── brain_advise : decision stress-test ─────────────────────
    defineTool(server, 'brain_advise', {
        title: '⚖️ Stress-test d\'une décision (GO / NO-GO / CAUTION)',
        description: "Confronte une décision à la mémoire (contradictions, raisonnement risques), rend un verdict GO/NO-GO/CAUTION avec watchpoints.",
        inputSchema: { decision: z.string(), context: z.string().optional() },
    }, async (args) => {
        const decision = args.decision.trim();
        const context = args.context?.trim() || '';
        const [contraR, reasonText, decisions] = await Promise.all([
            gbCall('contradiction_check', { concept: decision }),
            reason(`Quels sont les risques et les bénéfices de : ${decision}`),
            readJson(DECISIONS_PATH, []),
        ]);
        const ctxText = `${contraR.text || ''} ${reasonText}`.toLowerCase();
        let risk = 0;
        for (const w of ['conflit', 'contradiction', 'risque', 'fragile', 'incompatible', 'bloque', 'rupture', 'incohér', 'manque', 'inconnu'])
            if (ctxText.includes(w))
                risk += 1;
        for (const w of ['cohérent', 'aligné', 'supporté', 'éprouvé', 'stable', 'précédent', 'similaire', 'déjà fait', 'validé'])
            if (ctxText.includes(w))
                risk -= 1;
        const decTokens = new Set(tokenize(decision));
        const past = (Array.isArray(decisions) ? decisions : []).map((d) => ({ ...d, overlap: tokenize(d.text || d.content || '').filter((t) => decTokens.has(t)).length }))
            .filter((d) => d.overlap >= 2).sort((a, b) => b.overlap - a.overlap).slice(0, 3);
        let verdict, verdictEmoji;
        if (risk >= 3) {
            verdict = 'NO-GO';
            verdictEmoji = '🛑';
        }
        else if (risk >= 1) {
            verdict = 'CAUTION';
            verdictEmoji = '⚠️';
        }
        else if (risk <= -2) {
            verdict = 'GO';
            verdictEmoji = '✅';
        }
        else {
            verdict = 'GO PRUDENT';
            verdictEmoji = '🟡';
        }
        const parts = [`# ${verdictEmoji} Verdict : **${verdict}**`, '', `**Décision** : ${escapeMd(decision)}`, context ? `**Contexte** : ${escapeMd(context)}` : '', `**Score de risque** : ${risk} (positif = risqué)`, ''].filter(Boolean);
        if (contraR.text && contraR.text.length > 20 && !contraR.error) {
            parts.push(`## 🔀 Contradictions détectées`, extractLines(contraR.text, 6).join('\n'), '');
        }
        parts.push(`## 🧮 Raisonnement`, extractLines(reasonText, 8).join('\n'), '');
        if (past.length) {
            parts.push(`## 📜 Décisions similaires passées`);
            for (const d of past)
                parts.push(`- _${d.timestamp ? new Date(d.timestamp).toLocaleDateString('fr-FR') : '?'}_ — ${escapeMd(d.text || d.content || '').slice(0, 120)}`);
            parts.push('');
        }
        parts.push(`## 👁️ Watchpoints`);
        const wp = [];
        if (risk >= 1)
            wp.push('Surveiller les contradictions soulevées avant de t\'engager.');
        wp.push(past.length ? 'Comparer avec les décisions passées — qu\'est-ce qui a changé depuis ?' : 'Aucun précédent en mémoire — terrain nouveau.');
        wp.push('Logguer cette décision (`decision` tool) une fois prise.');
        parts.push(wp.map(w => `- ${w}`).join('\n'));
        logEvent('brain_advise', { decision: decision.slice(0, 80), verdict, risk });
        return R.ok(parts.join('\n'));
    });
    // ── brain_critic : adversarial review ───────────────────────
    defineTool(server, 'brain_critic', {
        title: '😈 Avocat du diable (revue adversariale)',
        description: "Attaque un plan/idée : faiblesses, suppositions cachées, contradictions, alternatives ignorées. AVANT d'engager un effort.",
        inputSchema: { proposal: z.string() },
    }, async (args) => {
        const P = args.proposal.trim();
        const [contraR, searchR, reasonText] = await Promise.all([
            gbCall('contradiction_check', { concept: P }),
            gbCall('search_brain', { query: P, limit: 5 }),
            reason(`Joue l'avocat du diable contre : ${P}. Liste : (1) suppositions cachées, (2) faiblesses, (3) alternatives ignorées, (4) ce qui pourrait mal tourner.`),
        ]);
        const parts = [`# 😈 Revue adversariale`, '', `**Proposition** : ${escapeMd(P)}`, '', `## ⚔️ Attaque`, capTokens(compact(reasonText), 1000), ''];
        if (contraR.text && !contraR.error && contraR.text.trim().length > 30) {
            parts.push(`## 🔀 Contradictions en mémoire`, extractLines(contraR.text, 5).join('\n'), '');
        }
        if (searchR.text && !searchR.error) {
            parts.push(`## 📚 Évidences pour/contre`, capTokens(compact(searchR.text), 400));
        }
        logEvent('brain_critic', { p: P.slice(0, 80) });
        return R.ok(parts.join('\n'));
    });
    // ── brain_synthesize : narrative multi-source ───────────────
    defineTool(server, 'brain_synthesize', {
        title: '🧬 Synthèse multi-source sur un topic',
        description: "Combine notes, décisions, improvements en UNE narration cohérente. Plus narratif que brain_pack. Absorbe insight_summary/auto_summary/brain_speak.",
        inputSchema: { topic: z.string(), angle: z.enum(['état', 'évolution', 'décisions', 'risques']).optional() },
    }, async (args) => {
        const topic = args.topic.trim();
        const angle = args.angle ?? 'état';
        const [searchR, decisions, , imp] = await Promise.all([
            gbCall('search_brain', { query: topic, limit: 8 }),
            readJson(DECISIONS_PATH, []), cachedSatellites(), cachedImprovements(),
        ]);
        const tk = new Set(tokenize(topic).map(t => t.toLowerCase()));
        const relevantDec = (Array.isArray(decisions) ? decisions : [])
            .filter((d) => [...tk].some(t => (d.text || d.content || '').toLowerCase().includes(t)))
            .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, 8);
        const relevantImp = imp.filter(i => [...tk].some(t => (i.title || '').toLowerCase().includes(t))).slice(0, 8);
        let evidenceText = '';
        if (searchR.text && !searchR.error)
            evidenceText += `\n[NOTES]\n${searchR.text.slice(0, 1200)}`;
        if (relevantDec.length)
            evidenceText += `\n[DÉCISIONS]\n` + relevantDec.map((d) => `- ${new Date(d.timestamp || 0).toLocaleDateString('fr-FR')}: ${(d.text || d.content || '').slice(0, 200)}`).join('\n');
        if (relevantImp.length)
            evidenceText += `\n[IMPROVEMENTS]\n` + relevantImp.map(i => `- [${i.done ? '✓' : '○'}][${i.priority}] ${(i.title || '').slice(0, 100)}`).join('\n');
        const angleHint = {
            'état': `Décris l'état ACTUEL de "${topic}" : où on en est, ce qui marche, ce qui bloque.`,
            'évolution': `Trace l'évolution de "${topic}" : décisions clés, virages, leçons.`,
            'décisions': `Reconstitue le fil des décisions sur "${topic}".`,
            'risques': `Identifie les risques actuels et latents sur "${topic}".`,
        }[angle];
        const synthText = await reason(`${angleHint}\n\nÉvidences :${evidenceText}`);
        const hits = (searchR.text || '').split('\n').filter(l => l.startsWith('-') || l.startsWith('>')).length;
        return R.ok([
            `# 🧬 Synthèse · ${escapeMd(topic)} _(angle: ${angle})_`, '',
            capTokens(compact(synthText), 1500), '', `---`,
            `_Sources : ${relevantDec.length} décisions · ${relevantImp.length} improvements · ${hits || '?'} hits notes_`,
        ].join('\n'));
    });
};
