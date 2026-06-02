// ═══════════════════════════════════════════════════════════════
// Internal reasoning helpers.
//
// The old `reason` / `deep_reason` tools were merged into brain_chain
// per the audit. Their logic survives here as plain functions that the
// flagship brain_* tools call directly (no tool round-trip).
// ═══════════════════════════════════════════════════════════════
import * as path from 'path';
import { DECISIONS_PATH, HYPOTHESES_PATH } from './config.js';
import { readNote } from './vault.js';
import { tokenize } from './markdown.js';
import { smartSearch } from './search.js';
import { cachedImprovements, PRIORITY_WEIGHT } from './improvements.js';
import { cachedSatellites } from './satellites.js';
function parseJsonl(raw) {
    if (!raw)
        return [];
    return raw.split('\n').filter(Boolean)
        .map(l => { try {
        return JSON.parse(l);
    }
    catch {
        return null;
    } })
        .filter(Boolean);
}
/** Multi-hop reasoning over the vault. Returns Markdown. */
export async function reason(question, maxHops = 3) {
    const hops = [];
    const search = await smartSearch(question, 5);
    hops.push({ n: 1, label: 'Recherche sémantique', found: search.slice(0, 3).map(r => `${r.repo}/${r.section}`).join(', ') || 'rien' });
    const reposInvolved = [...new Set(search.map(r => r.repo))];
    const imp = await cachedImprovements();
    const relatedImp = imp.filter(i => reposInvolved.includes(i.repo) && !i.done).slice(0, 5);
    hops.push({ n: 2, label: 'Improvements liées', found: relatedImp.map(i => `[${i.repo}] ${i.title.slice(0, 50)}`).join(' · ') || 'aucune' });
    let decisions = [];
    if (maxHops >= 3) {
        const qTok = new Set(tokenize(question));
        decisions = parseJsonl(await readNote(DECISIONS_PATH))
            .map(d => {
            let score = 0;
            for (const t of tokenize(`${d.title ?? ''} ${d.reason ?? ''}`))
                if (qTok.has(t))
                    score++;
            return { d, score };
        })
            .filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(x => x.d);
        hops.push({ n: 3, label: 'Décisions historiques', found: decisions.map(d => `${(d.date ?? '').slice(0, 10)} · ${d.title}`).join(' · ') || 'aucune' });
    }
    if (maxHops >= 4) {
        const sats = await cachedSatellites();
        const qTok = new Set(tokenize(question).filter(t => t.length > 3));
        const reflections = sats.filter(s => s.fm.kind === 'reflection').map(s => {
            const sTok = new Set(tokenize(s.body).filter(t => t.length > 3));
            let shared = 0;
            for (const t of qTok)
                if (sTok.has(t))
                    shared++;
            return { s, score: shared / Math.max(1, Math.sqrt(qTok.size * sTok.size)) };
        }).filter(x => x.score > 0.05).sort((a, b) => b.score - a.score).slice(0, 2);
        hops.push({ n: 4, label: 'Réflexions antérieures', found: reflections.map(x => `${x.s.repo}/${path.basename(x.s.path).slice(0, 40)}`).join(' · ') || 'aucune' });
    }
    const synth = [];
    if (search.length === 0 && relatedImp.length === 0) {
        synth.push('Le brain ne contient pas de signal sur ce sujet. Démarre par une `quick_note` ou un `add_improvement`.');
    }
    else {
        if (search.length)
            synth.push(`Le sujet apparaît dans **${reposInvolved.join(', ')}**.`);
        if (relatedImp.length)
            synth.push(`Action immédiate liée : **[${relatedImp[0].repo}] ${relatedImp[0].title}** (${relatedImp[0].priority}/${relatedImp[0].category}).`);
        if (decisions.length)
            synth.push(`${decisions.length} décision(s) passée(s) éclairent ce sujet.`);
    }
    return `# 🧩 Raisonnement : ${question}\n\n` +
        hops.map(h => `**Hop ${h.n}** — ${h.label}\n  ${h.found}`).join('\n\n') +
        `\n\n## Synthèse\n${synth.join('\n')}`;
}
/** Evidence-chain reasoning with a confidence score. Returns Markdown. */
export async function deepReason(question, depth = 'medium') {
    const searchLimit = depth === 'shallow' ? 3 : depth === 'medium' ? 6 : 10;
    const evidence = [];
    const contradictions = [];
    const qTok = new Set(tokenize(question).filter(t => t.length > 2));
    const searchHits = await smartSearch(question, searchLimit);
    for (const h of searchHits) {
        evidence.push({ type: 'note', weight: Math.min(h.score / 5, 1), source: `${h.repo}/${h.section}`, excerpt: h.excerpt.slice(0, 100) });
    }
    const imp = await cachedImprovements();
    const relImp = imp.filter(i => tokenize(`${i.title} ${i.rationale}`).some(t => qTok.has(t))).slice(0, 5);
    for (const i of relImp) {
        evidence.push({ type: i.done ? 'resolved' : 'open', weight: i.done ? 0.4 : 0.6, source: `${i.repo}/${i.category}`, excerpt: i.title.slice(0, 80) });
    }
    if (depth !== 'shallow') {
        const decisions = parseJsonl(await readNote(DECISIONS_PATH))
            .filter(d => tokenize(`${d.title ?? ''} ${d.reason ?? ''}`).some(t => qTok.has(t))).slice(0, 3);
        for (const d of decisions) {
            evidence.push({ type: 'decision', weight: 0.8, source: `${(d.date ?? '').slice(0, 10)} [${d.repo ?? 'cross'}]`, excerpt: `${d.title} — ${d.reason ?? ''}`.slice(0, 80) });
        }
    }
    if (depth === 'deep') {
        const hyps = parseJsonl(await readNote(HYPOTHESES_PATH))
            .filter(h => tokenize(h.claim ?? '').some(t => qTok.has(t))).slice(0, 2);
        for (const h of hyps) {
            const entry = { type: 'hypothesis', weight: 0.3, source: `h:${h.id}`, excerpt: (h.claim ?? '').slice(0, 80) };
            if (h.status === 'refuted')
                contradictions.push(entry);
            else
                evidence.push(entry);
        }
    }
    const evidenceWeight = evidence.reduce((s, e) => s + e.weight, 0);
    const rawConf = Math.min(evidenceWeight / Math.max(searchLimit * 0.8, 1), 1);
    const confidence = Math.max(0, Math.round((rawConf - contradictions.length * 0.1) * 100));
    const confLabel = confidence >= 70 ? '🟢 Haute' : confidence >= 40 ? '🟡 Moyenne' : '🔴 Basse';
    const reposInvolved = [...new Set([...searchHits.map(h => h.repo), ...relImp.map(i => i.repo)])];
    const openRel = relImp.filter(i => !i.done);
    const synth = [];
    if (reposInvolved.length)
        synth.push(`Le sujet touche : **${reposInvolved.join(', ')}**.`);
    if (evidence.some(e => e.type === 'decision'))
        synth.push('Des décisions architecturales documentées sont pertinentes.');
    if (openRel.length) {
        const top = openRel.sort((a, b) => (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0))[0];
        synth.push(`Action directe : **[${top.repo}] ${top.title}** _(${top.priority})_.`);
    }
    if (contradictions.length)
        synth.push(`⚠️ ${contradictions.length} contradiction(s) avec des hypothèses précédentes.`);
    if (!evidence.length)
        synth.push('Vault sans signal sur ce sujet — commence par `quick_note` ou `add_improvement`.');
    return `# 🧠 Deep Reason : ${question.slice(0, 60)}\n\n` +
        `**Confiance** : ${confidence}/100 ${confLabel} · ${evidence.length} preuves · ${contradictions.length} contradictions\n\n` +
        `## Chaîne d'évidence\n${evidence.slice(0, 6).map(e => `  - [${e.type}] ${e.source} · _${e.excerpt}_`).join('\n') || '_aucune_'}\n\n` +
        (contradictions.length ? `## Contradictions\n${contradictions.map(e => `  - ⚡ [${e.type}] ${e.source} · _${e.excerpt}_`).join('\n')}\n\n` : '') +
        `## Synthèse\n${synth.join('\n') || '_Données insuffisantes._'}`;
}
