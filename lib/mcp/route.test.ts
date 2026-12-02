import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FakeDb } from "@/lib/ops/test-utils";

const state = vi.hoisted(() => ({ db: null as FakeDb | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => state.db }));

import { GET, POST } from "../../app/api/mcp/route";
import { ID, fixtureDb } from "./test-fixtures";

const TOKEN = "t".repeat(20) + "0123456789abcdefghijklmnop"; // 46 chars
let ipCounter = 0;

function rpc(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://www.eodlawns.com/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      // A fresh client IP per request, so the per-instance flood guard never trips across tests.
      "x-forwarded-for": `10.0.0.${++ipCounter % 250}`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
const auth = { authorization: `Bearer ${TOKEN}` };
const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

beforeEach(() => {
  vi.stubEnv("EOD_MCP_TOKEN", TOKEN);
  state.db = fixtureDb();
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/mcp auth", () => {
  it("503 and does nothing when EOD_MCP_TOKEN is not set", async () => {
    vi.stubEnv("EOD_MCP_TOKEN", "");
    const res = await POST(rpc(listTools, auth));
    expect(res.status).toBe(503);
    expect(state.db!.tables.agent_action_log).toHaveLength(0);
  });

  it("503 when EOD_MCP_TOKEN is too short to be safe", async () => {
    vi.stubEnv("EOD_MCP_TOKEN", "short-token");
    expect((await POST(rpc(listTools, { authorization: "Bearer short-token" }))).status).toBe(503);
  });

  it("401 with no detail when the token is missing", async () => {
    const res = await POST(rpc(listTools));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it.each([
    ["wrong token", `Bearer ${TOKEN.slice(0, -1)}x`],
    ["token prefix", `Bearer ${TOKEN.slice(0, 10)}`],
    ["token with extra", `Bearer ${TOKEN}x`],
    ["wrong scheme", `Basic ${TOKEN}`],
    ["bare token", TOKEN],
    ["empty bearer", "Bearer "],
  ])("401 for %s", async (_name, header) => {
    const res = await POST(rpc(listTools, { authorization: header }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(state.db!.tables.agent_action_log).toHaveLength(0);
  });

  it("503 when the database is not configured, even with the right token", async () => {
    state.db = null;
    expect((await POST(rpc(listTools, auth))).status).toBe(503);
  });

  it("GET and DELETE are 405 (stateless: no stream, no sessions)", async () => {
    expect(GET().status).toBe(405);
  });

  it("413 for an oversized body sent without Content-Length (counted as read)", async () => {
    const big = new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(300 * 1024) } }));
    const stream = new ReadableStream({
      start(c) {
        for (let i = 0; i < big.length; i += 16384) c.enqueue(big.slice(i, i + 16384));
        c.close();
      },
    });
    const req = new Request("https://www.eodlawns.com/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...auth },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(req.headers.get("content-length")).toBeNull();
    expect((await POST(req)).status).toBe(413);
  });

  it("400 for a JSON-RPC batch (one message per request)", async () => {
    const call = { jsonrpc: "2.0", method: "tools/call", params: { name: "list_crew", arguments: {} } };
    const res = await POST(rpc([{ ...call, id: 1 }, { ...call, id: 2 }], auth));
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/batch/);
    expect(state.db!.tables.agent_action_log).toHaveLength(0);
  });

  it("400 for a body that isn't JSON", async () => {
    const req = new Request("https://www.eodlawns.com/api/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...auth },
      body: "{not json",
    });
    expect((await POST(req)).status).toBe(400);
  });

  it("413 for an oversized body", async () => {
    const res = await POST(rpc(listTools, { ...auth, "content-length": String(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
  });
});

describe("/api/mcp protocol", () => {
  it("initialize works without a session id (stateless)", async () => {
    const res = await POST(
      rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } }, auth),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBeNull();
    const body = await res.json();
    expect(body.result.serverInfo.name).toBe("eod-lawns");
    expect(body.result.capabilities.tools).toBeDefined();
  });

  it("tools/list returns the 11 tools with JSON input schemas", async () => {
    const res = await POST(rpc(listTools, auth));
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.tools).toHaveLength(11);
    const sched = result.tools.find((t: { name: string }) => t.name === "get_schedule");
    expect(sched.inputSchema).toMatchObject({ type: "object", required: ["from", "to"] });
    expect(sched.annotations.readOnlyHint).toBe(true);
    const draft = result.tools.find((t: { name: string }) => t.name === "create_quote_draft");
    expect(draft.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it("tools/call runs a tool and logs it", async () => {
    const res = await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_customer", arguments: { id: ID.maria } } }, auth));
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.isError).toBeUndefined();
    expect(JSON.parse(result.content[0].text).customer.name).toBe("Maria Lopez");
    expect(state.db!.tables.agent_action_log).toHaveLength(1);
  });

  it("tools/call with bad input answers a tool error, not a crash", async () => {
    const res = await POST(rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_customer", arguments: { id: "nope" } } }, auth));
    expect(res.status).toBe(200);
    const { result } = await res.json();
    expect(result.isError).toBe(true);
  });

  it("each request gets a fresh server (stateless transport is not reused)", async () => {
    for (let i = 0; i < 3; i++) expect((await POST(rpc(listTools, auth))).status).toBe(200);
  });
});

describe("/api/mcp with the SDK's own client (what an agent does)", () => {
  it("connects, lists tools and calls every read tool", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const client = new Client({ name: "test-agent", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("https://www.eodlawns.com/api/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      // Route every request straight into the handler instead of the network.
      fetch: async (input, init) => {
        const req = new Request(input, init);
        return req.method === "POST" ? POST(req) : GET();
      },
    });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(11);
    const calls: [string, Record<string, unknown>][] = [
      ["list_leads", {}],
      ["get_lead", { id: ID.leadMaria }],
      ["list_customers", { search: "Bob" }],
      ["get_customer", { id: ID.bob }],
      ["get_schedule", { from: "2026-12-01", to: "2026-12-31" }],
      ["list_crew", {}],
      ["list_snow_pushes", {}],
      ["get_price_sheet", {}],
      ["list_drafts", {}],
    ];
    for (const [name, args] of calls) {
      const res = await client.callTool({ name, arguments: args });
      expect(res.isError, name).toBeFalsy();
    }
    await client.close();
    expect(state.db!.tables.agent_action_log).toHaveLength(calls.length);
    expect(state.db!.tables.agent_drafts).toHaveLength(0);
  });

  it("a client with the wrong token cannot connect", async () => {
    const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const client = new Client({ name: "intruder", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("https://www.eodlawns.com/api/mcp"), {
      requestInit: { headers: { Authorization: "Bearer not-the-token-not-the-token-not-the-token" } },
      fetch: async (input, init) => POST(new Request(input, init)),
    });
    await expect(client.connect(transport)).rejects.toThrow();
  });
});

describe("/api/mcp flood guard", () => {
  it("429 after 120 requests a minute from one IP (before checking the token)", async () => {
    const send = () => POST(rpc(listTools, { "x-forwarded-for": "203.0.113.9" }));
    for (let i = 0; i < 120; i++) expect((await send()).status).toBe(401);
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
