import { DECISIONS_PATH } from './config.js';
import { readNote } from './vault.js';
export async function readDecisions() {
    const raw = await readNote(DECISIONS_PATH);
    if (!raw)
        return [];
    const out = [];
    for (const line of raw.split('\n')) {
        if (!line.trim())
            continue;
        try {
            const d = JSON.parse(line);
            const when = typeof d.timestamp === 'number'
                ? d.timestamp
                : (d.date ? Date.parse(d.date) || 0 : 0);
            out.push({
                when,
                title: d.title || d.text || '',
                text: d.reason || d.text || d.content || '',
                repo: d.repo ?? null,
            });
        }
        catch { /* skip malformed line */ }
    }
    return out.sort((a, b) => b.when - a.when);
}
