/**
 * Smoke test for the agent tools endpoint: connects like the agent does, lists the tools, and calls
 * every READ tool once. Never calls the draft tools, so it writes nothing except agent_action_log rows.
 *
 *   EOD_MCP_TOKEN=... npm run mcp:smoke                          # http://localhost:3000/api/mcp
 *   EOD_MCP_TOKEN=... MCP_URL=https://<preview>.vercel.app/api/mcp npm run mcp:smoke
 *
 * Point it at a dev server or a preview deployment backed by a dev database. The token is read from
 * the environment and never printed. Exits 1 if any call fails.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_URL ?? "http://localhost:3000/api/mcp";
const token = process.env.EOD_MCP_TOKEN;
if (!token) {
  console.error("Set EOD_MCP_TOKEN (the same value the server has).");
  process.exit(2);
}

function localDate(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

type Text = { type: string; text?: string };

async function main() {
  const client = new Client({ name: "eod-mcp-smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  console.log(`connected to ${url}`);

  const { tools } = await client.listTools();
  console.log(`tools (${tools.length}): ${tools.map((t) => t.name).join(", ")}`);

  let failures = 0;
  async function call(name: string, args: Record<string, unknown> = {}) {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as Text[]).find((c) => c.type === "text")?.text ?? "";
    const body = (() => {
      try {
        return JSON.parse(text) as Record<string, unknown>;
      } catch {
        return { raw: text };
      }
    })();
    const ok = !res.isError;
    if (!ok) failures++;
    // Shape only (counts and keys), not the records themselves.
    const summary = Object.entries(body)
      .map(([k, v]) => (Array.isArray(v) ? `${k}=${v.length}` : typeof v === "object" && v !== null ? `${k}={…}` : `${k}=${JSON.stringify(v)}`))
      .join(" ");
    console.log(`${ok ? "ok  " : "FAIL"} ${name} ${JSON.stringify(args)} -> ${summary}`);
    return body;
  }

  const today = new Date();
  const leads = (await call("list_leads", { limit: 5 })) as { leads?: { id: string }[] };
  await call("list_leads", { stale_days: 7, limit: 5 });
  if (leads.leads?.[0]) await call("get_lead", { id: leads.leads[0].id });
  else console.log("skip get_lead (no leads)");
  const customers = (await call("list_customers", { limit: 5 })) as { customers?: { id: string }[] };
  if (customers.customers?.[0]) await call("get_customer", { id: customers.customers[0].id });
  else console.log("skip get_customer (no customers)");
  await call("get_schedule", { from: localDate(today), to: localDate(new Date(today.getTime() + 6 * 86_400_000)) });
  await call("list_crew");
  await call("list_snow_pushes", { month: localDate(today).slice(0, 7) });
  await call("get_price_sheet");
  await call("list_drafts", { status: "pending_owner" });

  await client.close();
  if (failures) {
    console.error(`${failures} call(s) failed`);
    process.exit(1);
  }
  console.log("all read tools answered");
}

main().catch((e) => {
  console.error("smoke test failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
