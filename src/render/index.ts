// ═══════════════════════════════════════════════════════════════
// Shared text-rendering layer.
//
// Every tool emits Markdown through these helpers so the whole brain
// speaks with ONE visual voice instead of 114 hand-rolled styles.
// Conventions live here and nowhere else.
// ═══════════════════════════════════════════════════════════════

import type { ToolResult } from '../core/types.js';

// ── Canonical iconography (single source of truth) ───────────
export const PRIORITY_ICON: Record<string, string> = {
  critical: '🔴', high: '🟠', medium: '🟡', low: '⚪',
};

export const ENERGY_ICON: Record<string, string> = { high: '🔥', med: '🌤️', low: '🌙' };

export const RANK_ICON = ['🥇', '🥈', '🥉'];

const CALLOUT_ICON = { info: 'ℹ️', success: '✅', warn: '⚠️', danger: '🛑', tip: '💡' } as const;
export type CalloutKind = keyof typeof CALLOUT_ICON;

// ── Block builders ───────────────────────────────────────────
export function h1(title: string, emoji = ''): string {
  return `# ${emoji ? emoji + ' ' : ''}${title}`;
}
export function h2(title: string, emoji = ''): string {
  return `## ${emoji ? emoji + ' ' : ''}${title}`;
}

/** Dim secondary line — `_a · b · c_`. Falsy parts dropped. */
export function meta(...parts: Array<string | number | false | null | undefined>): string {
  const kept = parts.filter(p => p !== false && p != null && p !== '').map(String);
  return kept.length ? `_${kept.join(' · ')}_` : '';
}

/** KPI strip: `**12** repos · **40**⭐ · top **TS**`. */
export function kpis(items: Array<{ value: string | number; label?: string }>): string {
  return items.map(i => `**${i.value}**${i.label ? ' ' + i.label : ''}`).join(' · ');
}

export function bullets(items: Array<string | false | null | undefined>): string {
  return items.filter(Boolean).map(i => `- ${i}`).join('\n');
}

/** Markdown table. Cells are stringified as-is (escape upstream). */
export function table(headers: string[], rows: Array<Array<string | number>>): string {
  const head = `| ${headers.join(' | ')} |`;
  const sep = `|${headers.map(() => '---').join('|')}|`;
  const body = rows.map(r => `| ${r.map(c => String(c)).join(' | ')} |`).join('\n');
  return `${head}\n${sep}\n${body}`;
}

/** Unicode meter, e.g. score/health bars. width default 12. */
export function bar(value: number, max: number, width = 12): string {
  const ratio = max <= 0 ? 0 : Math.max(0, Math.min(1, value / max));
  const filled = Math.round(ratio * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

const SPARK = '▁▂▃▄▅▆▇█';
export function sparkline(values: number[]): string {
  if (!values.length) return '';
  const max = Math.max(...values), min = Math.min(...values);
  const span = max - min || 1;
  return values.map(v => SPARK[Math.round(((v - min) / span) * (SPARK.length - 1))]).join('');
}

export function callout(kind: CalloutKind, text: string): string {
  return `> ${CALLOUT_ICON[kind]} ${text}`;
}

export function priorityBadge(priority: string): string {
  return `${PRIORITY_ICON[priority] ?? '·'} ${priority}`;
}

export const rule = '---';

/** Join blocks, dropping empties, collapsing >2 blank lines. */
export function blocks(...parts: Array<string | false | null | undefined>): string {
  return parts
    .filter(p => p !== false && p != null && p !== '')
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ── Terminal wrappers (what handlers return) ─────────────────
export function ok(text: string): ToolResult {
  return { content: [{ type: 'text', text }] };
}
export function fail(text: string): ToolResult {
  return { content: [{ type: 'text', text: text.startsWith('❌') ? text : `❌ ${text}` }], isError: true };
}
