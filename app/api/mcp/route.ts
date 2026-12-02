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

  const server = buildServer(db);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    const res = await transport.handleRequest(request);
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
