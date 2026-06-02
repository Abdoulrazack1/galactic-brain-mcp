import * as fs from 'fs/promises';
import * as path from 'path';
import { VAULT_PATH, BRAIN_DIR, EVENT_LOG } from './config.js';
// ── Append-only event log ────────────────────────────────────
// Passive telemetry consumed by brain_brief / brain_now for recency
// signals. NOTE (refonte): the old "learning" consolidation loop
// (calibrate/feedback/brain_consolidate) was removed — it required
// manual discipline and was never used. Events stay as a passive
// signal source only.
async function ensureBrainDir() {
    try {
        await fs.mkdir(path.join(VAULT_PATH, BRAIN_DIR), { recursive: true });
    }
    catch { /* noop */ }
}
/** Fire-and-forget — never blocks or throws into the caller. */
export function logEvent(type, data = {}) {
    void (async () => {
        try {
            await ensureBrainDir();
            const line = JSON.stringify({ t: Date.now(), type, ...data }) + '\n';
            await fs.appendFile(path.join(VAULT_PATH, EVENT_LOG), line, 'utf8');
        }
        catch { /* telemetry must never break a tool */ }
    })();
}
export async function readEvents(opts = {}) {
    try {
        const raw = await fs.readFile(path.join(VAULT_PATH, EVENT_LOG), 'utf8');
        const lines = raw.split('\n').filter(Boolean);
        const cutoff = opts.since_days ? Date.now() - opts.since_days * 86400000 : 0;
        const events = [];
        for (const l of lines) {
            try {
                const e = JSON.parse(l);
                if (cutoff && e.t < cutoff)
                    continue;
                if (opts.type && e.type !== opts.type)
                    continue;
                events.push(e);
            }
            catch { /* skip malformed line */ }
        }
        return events;
    }
    catch {
        return [];
    }
}
export function hourLabel(d = new Date()) {
    const h = d.getHours();
    if (h < 6)
        return { greet: 'Nuit profonde', energy: 'low', emoji: '🌙' };
    if (h < 11)
        return { greet: 'Bonjour', energy: 'high', emoji: '🌅' };
    if (h < 14)
        return { greet: 'Midi', energy: 'med', emoji: '🌤️' };
    if (h < 18)
        return { greet: 'Après-midi', energy: 'med', emoji: '☀️' };
    if (h < 22)
        return { greet: 'Bonsoir', energy: 'low', emoji: '🌆' };
    return { greet: 'Tard', energy: 'low', emoji: '🌃' };
}
