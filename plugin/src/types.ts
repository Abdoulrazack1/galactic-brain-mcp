// ── Shape of GalacticBrain/_mcp_export.json ──────────────────
export interface ExportRepo {
  id: number;
  name: string;
  description: string;
  language: string | null;
  topics: string[];
  stars: number;
  url: string;
  last_pushed: string;
  note_path: string;
}

export interface ExportStack {
  name: string;
  category: string;
  count: number;
  repoIds: number[];
  color: number;
  icon: string;
}

export interface ExportTopic {
  topic: string;
  repo_names: string[];
}

export interface ExportData {
  generated_at: string;
  github_username: string;
  user_summary: {
    total_repos: number;
    total_stars: number;
    languages_count: number;
    most_used_language: string;
    most_active_repo: string;
  };
  repos: ExportRepo[];
  stack: ExportStack[];
  topic_constellations: ExportTopic[];
}

// ── Graph model (what the scene renders) ─────────────────────
export type NodeCategory = 'user' | 'repo' | 'stack' | 'topic' | 'claude';

export interface GraphNode {
  id: string;
  label: string;
  category: NodeCategory;
  color: number;       // 0xRRGGBB
  size: number;        // world units
  x: number; y: number; z: number;
  notePath?: string;   // repos open their note on click
  meta?: string;       // secondary line for the info panel
}

export interface GraphEdge {
  a: number;           // node index
  b: number;           // node index
  color: number;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
