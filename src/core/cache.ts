// ── Mutation bus ─────────────────────────────────────────────
// Lets write paths in `vault.ts` invalidate caches owned by other
// modules (satellites, improvements, search index) WITHOUT importing
// them — avoids a circular dependency. Consumers subscribe at load.

type MutationListener = () => void;
const listeners: MutationListener[] = [];

export function onMutation(fn: MutationListener): void {
  listeners.push(fn);
}

export function notifyMutation(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* never let cache invalidation throw */ }
  }
}

// ── Tiny time helpers (used everywhere) ──────────────────────
export function nowIso(): string { return new Date().toISOString(); }
export function todayDate(): string { return new Date().toISOString().slice(0, 10); }
