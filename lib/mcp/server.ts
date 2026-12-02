/**
 * MCP server for /api/mcp: lists TOOLS and runs tool calls, logging every call to agent_action_log.
 *
 * Uses the SDK's low-level Server (not McpServer) so input validation is ours: an invalid or unknown
 * call is still answered as a tool error AND logged, which McpServer's built-in validation would skip.
 * A new server is built per HTTP request (stateless; the SDK's stateless transport can't be reused).
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Db } from "@/lib/ops/types";
import { DbError, ToolInputError } from "./db";
import { TOOLS, type ToolDef } from "./tools";

export const SERVER_INFO = { name: "eod-lawns", version: "1.0.0" };

/** Tool calls allowed per rolling minute, counted in agent_action_log (global, not per instance). */
export const CALLS_PER_MINUTE = 60;

const INSTRUCTIONS =
  "EOD Lawns business data, read only, plus drafts for the owner. Nothing you do here contacts a customer, " +
  "changes the schedule, or touches payments: quotes and messages are saved as drafts (status pending_owner) " +
  "that the owner reviews and sends. Times are America/New_York.";

function inputJsonSchema(t: ToolDef) {
  const s = z.toJSONSchema(t.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  delete s.$schema;
  return { type: "object" as const, ...s };
}

const text = (v: unknown, isError = false): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(v) }], ...(isError ? { isError } : {}) });

async function log(db: Db, row: { tool: string; input_summary: Record<string, unknown>; row_count?: number | null; draft_id?: string | null; ok: boolean; error?: string | null }) {
  const { error } = await db.from("agent_action_log").insert({
    tool: row.tool.slice(0, 100),
    input_summary: row.input_summary,
    row_count: row.row_count ?? null,
    draft_id: row.draft_id ?? null,
    ok: row.ok,
    error: row.error ?? null,
  });
  if (error) console.error("[mcp] action log insert failed:", error.message);
}

/** Tool calls in the last minute; null when the count can't be read (treated as over the limit). */
export async function recentCalls(db: Db, now: Date): Promise<number | null> {
  const since = new Date(now.getTime() - 60_000).toISOString();
  const { data, error } = await db.from("agent_action_log").select("id").gte("created_at", since).limit(CALLS_PER_MINUTE + 1);
  if (error) {
    console.error("[mcp] rate-limit count failed:", error.message);
    return null;
  }
  return data.length;
}

/** Run one tool call: validate, rate-limit, run, log. Never throws. */
export async function callTool(db: Db, name: string, args: unknown, now = new Date()): Promise<CallToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) {
    await log(db, { tool: name, input_summary: {}, ok: false, error: "unknown_tool" });
    return text({ error: `unknown tool: ${name}` }, true);
  }
  const calls = await recentCalls(db, now);
  if (calls === null || calls >= CALLS_PER_MINUTE) {
    await log(db, { tool: name, input_summary: {}, ok: false, error: "rate_limited" });
    return text({ error: `rate limited: at most ${CALLS_PER_MINUTE} tool calls a minute, try again shortly` }, true);
  }
  const parsed = tool.input.safeParse(args ?? {});
  if (!parsed.success) {
    // Paths and messages only, never the values the agent sent.
    const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    await log(db, { tool: name, input_summary: { invalid_fields: issues.map((i) => i.path || "(root)") }, ok: false, error: "invalid_input" });
    return text({ error: "invalid input", issues }, true);
  }
  const summary = tool.summarize(parsed.data);
  try {
    const out = await tool.run(db, parsed.data, { now });
    await log(db, { tool: name, input_summary: summary, row_count: out.rowCount ?? null, draft_id: out.draftId ?? null, ok: true });
    return text(out.result);
  } catch (e) {
    if (e instanceof ToolInputError) {
      await log(db, { tool: name, input_summary: summary, ok: false, error: "bad_request" });
      return text({ error: e.message }, true);
    }
    console.error(`[mcp] ${name} failed:`, e instanceof DbError ? e.message : e);
    await log(db, { tool: name, input_summary: summary, ok: false, error: e instanceof DbError ? "database_error" : "internal_error" });
    return text({ error: "the tool failed; try again later" }, true);
  }
}

export function buildServer(db: Db): Server {
  const server = new Server(SERVER_INFO, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: inputJsonSchema(t),
      annotations: { readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => callTool(db, req.params.name, req.params.arguments));
  return server;
}
