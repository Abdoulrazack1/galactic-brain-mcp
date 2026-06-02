import type { ExportData, Graph, GraphNode, GraphEdge, ExportRepo } from './types';

// ── Palette (aligned with styles.css tokens) ─────────────────
export const COLORS = {
  user: 0xffffff,
  repo: 0x7c5cff,   // violet
  stack: 0x4ad6ff,  // cyan
  topic: 0xff5db1,  // pink
  claude: 0xff8855, // warm — satellites créés par l'IA
  edge: 0x3a3f66,
};

/** Per-repo Claude satellite notes scanned from the vault. */
export interface VaultExtras {
  claudeByRepo: Map<string, Array<{ label: string; path: string }>>;
}

const LANG_COLOR: Record<string, number> = {
  JavaScript: 0xffc757, TypeScript: 0x4ad6ff, HTML: 0xff8855,
  CSS: 0x6ee7c5, Python: 0x6ee7c5, PHP: 0x7c5cff, Vue: 0x42b883, Shell: 0x89e051,
};

// Deterministic pseudo-random from a string (stable layout across reloads).
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

// Point on a unit sphere via golden-angle Fibonacci distribution.
function fib(i: number, n: number): [number, number, number] {
  const phi = Math.acos(1 - 2 * ((i + 0.5) / n));
  const theta = Math.PI * (1 + Math.sqrt(5)) * i;
  return [Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta)];
}

const REPO_R = 70;        // radius of the repo shell
const SAT_R = 13;         // local cluster radius around a repo
const MAX_STACK = 4;      // satellites kept per repo (keeps clusters legible)
const MAX_TOPIC = 3;
const MAX_CLAUDE = 5;

/**
 * Clustered galaxy layout — the anti-hairball core.
 *
 * The user is the sun. Repos orbit on a sphere. Each repo's stack & topics
 * are instantiated as *local* satellites in a small cluster around THAT repo,
 * so every edge stays short and local — no lines crossing the whole scene.
 * Shared identity (same tech across repos) is conveyed by colour, not by a
 * shared node with long-range links.
 */
export function buildGraph(data: ExportData, extras?: VaultExtras): Graph {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  const userIdx = nodes.push({
    id: 'user', label: data.github_username, category: 'user',
    color: COLORS.user, size: 4.2, x: 0, y: 0, z: 0,
    meta: `${data.user_summary.total_repos} repos · top ${data.user_summary.most_used_language}`,
  }) - 1;

  const repos = data.repos;
  const stackByRepo = new Map<number, ExportData['stack']>();
  for (const s of data.stack) {
    for (const rid of s.repoIds) {
      if (!stackByRepo.has(rid)) stackByRepo.set(rid, []);
      stackByRepo.get(rid)!.push(s);
    }
  }
  const topicsByRepo = new Map<string, string[]>();
  for (const t of data.topic_constellations) {
    for (const rn of t.repo_names) {
      if (!topicsByRepo.has(rn)) topicsByRepo.set(rn, []);
      topicsByRepo.get(rn)!.push(t.topic);
    }
  }

  repos.forEach((repo: ExportRepo, i: number) => {
    const [ux, uy, uz] = fib(i, repos.length);
    const r = REPO_R * (0.82 + hash(repo.name) * 0.36);
    const rx = ux * r, ry = uy * r * 0.78, rz = uz * r; // slight vertical squash → disc-ish
    const lang = repo.language ?? '';
    const repoIdx = nodes.push({
      id: `repo:${repo.id}`, label: repo.name, category: 'repo',
      color: LANG_COLOR[lang] ?? COLORS.repo,
      size: 1.7 + Math.min(repo.stars, 20) * 0.05,
      x: rx, y: ry, z: rz, notePath: repo.note_path,
      meta: `${lang || '?'} · ⭐${repo.stars}`,
    }) - 1;
    edges.push({ a: userIdx, b: repoIdx, color: COLORS.edge });

    // Local satellites: top stacks + top topics + Claude notes for THIS repo.
    type Sat = { id: string; label: string; cat: 'stack' | 'topic' | 'claude'; color: number; size: number; meta: string; notePath?: string };
    const sats: Sat[] = [];
    const stacks = (stackByRepo.get(repo.id) ?? []).slice(0, MAX_STACK);
    for (const s of stacks) sats.push({ id: `stack:${repo.id}:${s.name}`, label: `${s.icon ?? ''}${s.name}`, cat: 'stack', color: s.color || COLORS.stack, size: 0.85, meta: 'stack' });
    const tops = (topicsByRepo.get(repo.name) ?? []).slice(0, MAX_TOPIC);
    for (const t of tops) sats.push({ id: `topic:${repo.id}:${t}`, label: `#${t}`, cat: 'topic', color: COLORS.topic, size: 0.7, meta: 'topic partagé' });
    const claude = (extras?.claudeByRepo.get(repo.name) ?? []).slice(0, MAX_CLAUDE);
    for (const c of claude) sats.push({ id: `claude:${c.path}`, label: c.label, cat: 'claude', color: COLORS.claude, size: 0.8, meta: 'note Claude', notePath: c.path });

    sats.forEach((sat, k) => {
      const [sx, sy, sz] = fib(k, Math.max(sats.length, 1));
      const jitter = 0.6 + hash(sat.id) * 0.5;
      const sIdx = nodes.push({
        id: sat.id, label: sat.label, category: sat.cat, color: sat.color, size: sat.size,
        x: rx + sx * SAT_R * jitter, y: ry + sy * SAT_R * jitter, z: rz + sz * SAT_R * jitter,
        meta: sat.meta, notePath: sat.notePath,
      }) - 1;
      edges.push({ a: repoIdx, b: sIdx, color: sat.color });
    });
  });

  return { nodes, edges };
}
