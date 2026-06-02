// ═══════════════════════════════════════════════════════════════
// Explicit tool registry.
//
// Replaces the old `server._registeredTools` reflection hack: tools
// are kept in a real Map so meta-tools can call siblings (`gbCall`)
// without poking at SDK internals.
// ═══════════════════════════════════════════════════════════════

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ZodRawShape } from 'zod';
import type { ToolResult } from './core/types.js';

export interface ToolSpec {
  title: string;
  description: string;
  inputSchema?: ZodRawShape;
}

type Handler<A> = (args: A) => Promise<ToolResult>;

const handlers = new Map<string, Handler<any>>();

/** Register a tool with the SDK *and* in our explicit map. */
export function defineTool<A = any>(
  server: McpServer,
  name: string,
  spec: ToolSpec,
  handler: Handler<A>,
): void {
  handlers.set(name, handler as Handler<any>);
  server.registerTool(
    name,
    { title: spec.title, description: spec.description, inputSchema: spec.inputSchema ?? {} },
    handler as any,
  );
}

export function toolNames(): string[] {
  return [...handlers.keys()];
}

/** Call a sibling tool and surface a flat { text } | { error }. */
export async function gbCall(
  name: string,
  params: Record<string, unknown> = {},
): Promise<{ text: string; raw?: ToolResult; error?: string }> {
  const h = handlers.get(name);
  if (!h) return { error: `handler ${name} indisponible`, text: '' };
  try {
    const r = await h(params);
    return { text: r?.content?.[0]?.text ?? '', raw: r };
  } catch (e) {
    return { error: (e as Error)?.message ?? String(e), text: '' };
  }
}

/** A family module exposes a `register(server)` entry point. */
export type ToolFamily = (server: McpServer) => void;
