import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { bearerMatches, configuredToken } from "@/lib/mcp/auth";
import { buildServer } from "@/lib/mcp/server";
import { clientIpFrom, createRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Agent tools endpoint: MCP over Streamable HTTP, stateless, JSON responses (no SSE, no sessions).
 * Read EOD Lawns data and save drafts for the owner; see lib/mcp/tools.ts for what it can and can't do.
 *
 * Order of checks: token configured (else 503, never runs open) -> per-instance flood guard ->
 * bearer token, constant time (else 401, no detail) -> database configured (else 503).
 * Tool calls are also capped at 60 a minute across all instances (lib/mcp/server.ts).
 */

// Cheap per-instance guard before any token or database work. The real cap is the logged-call count.
const flood = createRateLimiter({ limit: 120, windowMs: 60_000 });
const MAX_BODY_BYTES = 256 * 1024;

/** The body as text, or null if it is longer than `max` bytes (counted as read, not from headers). */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });

export async function POST(request: Request): Promise<Response> {
  const token = configuredToken();
  if (!token) return json(503, { error: "not configured" });

  const hit = flood.hit(clientIpFrom(request.headers));
  if (!hit.ok) return json(429, { error: "too many requests" }, { "retry-after": String(Math.ceil(hit.retryAfterMs / 1000)) });

  if (!bearerMatches(request.headers.get("authorization"), token)) {
    return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
  }

  const db = getSupabaseAdmin();
  if (!db) return json(503, { error: "not configured" });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_BODY_BYTES) return json(413, { error: "request too large" });
  const raw = await readCapped(request, MAX_BODY_BYTES);
  if (raw === null) return json(413, { error: "request too large" });
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(raw);
  } catch {
    return json(400, { jsonrpc: "2.0", error: { code: -32700, message: "parse error" }, id: null });
  }
  // One JSON-RPC message per request. Batches were dropped from MCP (2025-06-18) and would let one
  // request run many tool calls at once.
  if (Array.isArray(parsedBody)) {
    return json(400, { jsonrpc: "2.0", error: { code: -32600, message: "batch requests are not supported" }, id: null });
  }

  const server = buildServer(db);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: MAX_BODY_BYTES,
  });
  try {
    await server.connect(transport);
    const res = await transport.handleRequest(request, { parsedBody });
    res.headers.set("cache-control", "no-store");
    return res;
  } catch (e) {
    console.error("[mcp] request failed:", e instanceof Error ? e.message : e);
    return json(500, { jsonrpc: "2.0", error: { code: -32603, message: "internal error" }, id: null });
  } finally {
    await transport.close().catch(() => undefined);
    await server.close().catch(() => undefined);
  }
}

/** Stateless server: no standalone SSE stream and no sessions to delete. */
export function GET(): Response {
  return json(405, { error: "method not allowed" }, { allow: "POST" });
}
export const DELETE = GET;
