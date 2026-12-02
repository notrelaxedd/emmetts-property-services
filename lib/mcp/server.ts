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

type LogPatch = { input_summary?: Record<string, unknown>; row_count?: number | null; draft_id?: string | null; ok: boolean; error?: string | null };

/**
 * Reserve this call's log row BEFORE doing anything else, then count. Inserting first means calls that
 * arrive together (several requests at once, or a JSON-RPC batch) all see each other, so the limit
 * can't be raced. Returns the row id, or null when the log can't be written (the call is refused).
 */
async function reserve(db: Db, tool: string): Promise<{ id: string; created_at: string } | null> {
  const { data, error } = await db
    .from("agent_action_log")
    .insert({ tool: tool.slice(0, 100), input_summary: {}, ok: false, error: "in_progress" })
    .select("id, created_at")
    .single();
  if (error || !data) {
    console.error("[mcp] action log insert failed:", error?.message);
    return null;
  }
  return data;
}

async function finish(db: Db, logId: string, patch: LogPatch) {
  const { error } = await db
    .from("agent_action_log")
    .update({ ...patch, error: patch.ok ? null : patch.error ?? "error" })
    .eq("id", logId);
  if (error) console.error("[mcp] action log update failed:", error.message);
}

/**
 * Whether the call logged as `logId` is within the first CALLS_PER_MINUTE calls of the last minute
 * (oldest first). Calls that arrive together each see the others' rows, and exactly the earliest ones
 * pass. The window is measured on the database clock (this row's created_at), so server clock skew
 * can't move it. Null when the log can't be read (the call is refused).
 */
export async function withinLimit(db: Db, row: { id: string; created_at: string }): Promise<boolean | null> {
  const since = new Date(Date.parse(row.created_at) - 60_000).toISOString();
  const { data, error } = await db
    .from("agent_action_log")
    .select("id")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(CALLS_PER_MINUTE);
  if (error) {
    console.error("[mcp] rate-limit count failed:", error.message);
    return null;
  }
  return data.some((r) => r.id === row.id);
}

const FAILED = text({ error: "the tool failed; try again later" }, true);

/** Run one tool call: log, rate-limit, validate, run. Never throws. */
export async function callTool(db: Db, name: string, args: unknown, now = new Date()): Promise<CallToolResult> {
  const reserved = await reserve(db, name);
  if (!reserved) return FAILED;
  const logId = reserved.id;
  try {
    if (!(await withinLimit(db, reserved))) {
      await finish(db, logId, { ok: false, error: "rate_limited" });
      return text({ error: `rate limited: at most ${CALLS_PER_MINUTE} tool calls a minute, try again shortly` }, true);
    }
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) {
      await finish(db, logId, { ok: false, error: "unknown_tool" });
      return text({ error: `unknown tool: ${name}` }, true);
    }
    const parsed = tool.input.safeParse(args ?? {});
    if (!parsed.success) {
      // Paths and messages only, never the values the agent sent.
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      await finish(db, logId, { input_summary: { invalid_fields: issues.map((i) => i.path || "(root)") }, ok: false, error: "invalid_input" });
      return text({ error: "invalid input", issues }, true);
    }
    const summary = tool.summarize(parsed.data);
    try {
      const out = await tool.run(db, parsed.data, { now });
      await finish(db, logId, { input_summary: summary, row_count: out.rowCount ?? null, draft_id: out.draftId ?? null, ok: true });
      return text(out.result);
    } catch (e) {
      if (e instanceof ToolInputError) {
        await finish(db, logId, { input_summary: summary, ok: false, error: "bad_request" });
        return text({ error: e.message }, true);
      }
      throw e;
    }
  } catch (e) {
    console.error(`[mcp] ${name} failed:`, e instanceof DbError ? e.message : e);
    await finish(db, logId, { ok: false, error: e instanceof DbError ? "database_error" : "internal_error" });
    return FAILED;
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
