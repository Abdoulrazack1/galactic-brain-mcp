// ── Domain types ─────────────────────────────────────────────

export interface UserSummary {
  total_repos: number;
  total_stars: number;
  languages_count: number;
  most_used_language: string;
  most_active_repo: string;
}

export interface Repo {
  id: number;
  name: string;
  description: string;
  language: string | null;
  topics: string[];
  stars: number;
  /** Some tools historically read `stargazers_count`; kept optional for parity. */
  stargazers_count?: number;
  url: string;
  last_pushed: string;
  note_path: string;
}

export interface StackItem {
  name: string;
  category: string;
  count: number;
  repoIds: number[];
  color: number;
  icon: string;
}

export interface TopicConstellation {
  topic: string;
  repo_names: string[];
}

export interface ExportData {
  generated_at: string;
  github_username: string;
  user_summary: UserSummary;
  repos: Repo[];
  stack: StackItem[];
  topic_constellations: TopicConstellation[];
}

export type Priority = 'critical' | 'high' | 'medium' | 'low';
export type Category =
  | 'perf' | 'security' | 'ux' | 'code-quality' | 'testing'
  | 'docs' | 'feature' | 'bug' | 'devops' | 'architecture';
export type Effort = '<1h' | '1-4h' | '1d' | '2-3d' | '1w';

export interface Improvement {
  done: boolean;
  priority: string;
  category: string;
  effort: string;
  title: string;
  rationale: string;
  date: string;
  repo: string;
  created?: string;
}

export interface Frontmatter {
  [key: string]: string | string[] | undefined;
}

export interface Satellite {
  repo: string;
  path: string;
  fm: Frontmatter;
  body: string;
  size: number;
  mtime: number;
}

export interface NoteSection {
  heading: string;
  body: string;
}

export interface SearchHit {
  repo: string;
  section: string;
  score: number;
  notePath: string;
  excerpt: string;
}

/** Shape the MCP SDK expects back from a tool handler. */
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}
