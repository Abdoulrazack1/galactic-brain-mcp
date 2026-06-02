import { DECISIONS_PATH } from './config.js';
import { readNote } from './vault.js';

// Unified decision record. The vault holds TWO historical shapes:
//  • from the `decision` tool : { date, repo, title, reason, alternatives }
//  • from gb_session_ingest    : { timestamp, text, repo, auto }
// The old flagship tools read this .jsonl via readJson() (which fails on
// JSONL and silently returned []) — so decisions never surfaced. This
// normalises both shapes so brain_advise/pack/synthesize actually see them.

export interface Decision {
  when: number;       // epoch ms
  title: string;
  text: string;       // reason / free text
  repo: string | null;
}

export async function readDecisions(): Promise<Decision[]> {
  const raw = await readNote(DECISIONS_PATH);
  if (!raw) return [];
  const out: Decision[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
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
    } catch { /* skip malformed line */ }
  }
  return out.sort((a, b) => b.when - a.when);
}
