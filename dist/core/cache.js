// ── Mutation bus ─────────────────────────────────────────────
// Lets write paths in `vault.ts` invalidate caches owned by other
// modules (satellites, improvements, search index) WITHOUT importing
// them — avoids a circular dependency. Consumers subscribe at load.
const listeners = [];
export function onMutation(fn) {
    listeners.push(fn);
}
export function notifyMutation() {
    for (const fn of listeners) {
        try {
            fn();
        }
        catch { /* never let cache invalidation throw */ }
    }
}
// ── Tiny time helpers (used everywhere) ──────────────────────
export function nowIso() { return new Date().toISOString(); }
export function todayDate() { return new Date().toISOString().slice(0, 10); }
