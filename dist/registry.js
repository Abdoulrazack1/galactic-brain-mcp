// ═══════════════════════════════════════════════════════════════
// Explicit tool registry.
//
// Replaces the old `server._registeredTools` reflection hack: tools
// are kept in a real Map so meta-tools can call siblings (`gbCall`)
// without poking at SDK internals.
// ═══════════════════════════════════════════════════════════════
const handlers = new Map();
/** Register a tool with the SDK *and* in our explicit map. */
export function defineTool(server, name, spec, handler) {
    handlers.set(name, handler);
    server.registerTool(name, { title: spec.title, description: spec.description, inputSchema: spec.inputSchema ?? {} }, handler);
}
export function toolNames() {
    return [...handlers.keys()];
}
/** Call a sibling tool and surface a flat { text } | { error }. */
export async function gbCall(name, params = {}) {
    const h = handlers.get(name);
    if (!h)
        return { error: `handler ${name} indisponible`, text: '' };
    try {
        const r = await h(params);
        return { text: r?.content?.[0]?.text ?? '', raw: r };
    }
    catch (e) {
        return { error: e?.message ?? String(e), text: '' };
    }
}
