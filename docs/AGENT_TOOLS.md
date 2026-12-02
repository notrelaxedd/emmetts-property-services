# Agent tools (`/api/mcp`)

An outside AI agent (the owner's Hermes agent) connects here to read EOD Lawns business data and to
save **drafts** for the owner. Version 1 is read and draft only: it cannot contact a customer, change
the schedule, touch payments, or update or delete anything.

- **Endpoint:** `POST https://www.eodlawns.com/api/mcp`. Use the `www` host: the bare domain
  redirects, and MCP clients don't re-send a POST through a redirect.
- **Protocol:** MCP over Streamable HTTP. It is stateless, answers in JSON (no SSE stream) and keeps
  no sessions. `GET` and `DELETE` return 405.
- **Auth:** the agent sends `Authorization: Bearer <EOD_MCP_TOKEN>`.
  - The token is compared in constant time.
  - A wrong or missing token gets 401 with no detail.
  - If the token is unset (or under 32 characters), or the database isn't configured, the route
    answers 503 and does nothing.
- **Limits:**
  - 60 tool calls a minute, counted in `agent_action_log`. This limit holds across all serverless
    instances. Each call writes its log row before it runs, so calls sent at the same moment can't
    get past the limit together.
  - One JSON-RPC message per request; batches get a 400.
  - 120 requests a minute per IP, checked before the token in each instance's memory.
  - Request bodies up to 256 KB, counted as the body is read.
  - At most 100 rows per tool.
- **Database access:** the route uses the service-role Supabase client (`lib/supabase/admin.ts`,
  server-only). Nothing reaches the browser bundle.

## Tools (`lib/mcp/tools.ts`)

| Tool | Input | Returns |
| --- | --- | --- |
| `list_leads` | `status?`, `stale_days?`, `limit?` | Leads, newest first, with the customer, the services asked for and the last-contact time. A lead is stale when nothing has happened for `stale_days`: no new lead, no quote sent, no logged conversation and no sent message. |
| `get_lead` | `id` | One lead, its quotes and line items, and the customer's history. |
| `list_customers` | `search?`, `limit?` | Customers matched by name, address or phone (phone digits match whatever the formatting). |
| `get_customer` | `id` | One customer with their services (including recurring snow and mowing), leads, jobs and logged conversations. |
| `get_schedule` | `from`, `to` (YYYY-MM-DD, at most 31 days) | Jobs in that range (New York time), with address, services and the crew holding each job. |
| `list_crew` | — | Active crew, their weekly hours, and their time off and extra days from today on. |
| `list_snow_pushes` | `customer_id?`, `month?` | Pushes with date and price, plus a count and total per customer. |
| `get_price_sheet` | — | Rows from `price_sheet`. An empty sheet returns `{"rows": [], "note": "price sheet not filled in yet"}`. |
| `create_quote_draft` | `lead_id` or `customer_id`, `line_items[]`, `notes?` | Saves a quote draft with status `pending_owner`. `unit_price: null` means the owner prices it. |
| `create_message_draft` | `lead_id` or `customer_id`, `channel` (text or email), `body`, `subject?` | Saves a message draft with status `pending_owner`. Nothing is sent. |
| `list_drafts` | `status?` | Drafts, newest first. |

**What the tools return about customers:** name, address, phone, notes and services, plus a
`has_email` true/false.

**What they never return:**
- email addresses
- anything about payments or Stripe
- quote costs, profit and margin
- crew pay or crew contact details
- unsubscribe and respond tokens
- photo paths
- the text of quote messages (it holds pay links and the Stripe invoice URL)
- links in any other message (they are replaced with `[link removed]`)

Every tool call writes one row to `agent_action_log`. The row holds the tool name, an input summary
(ids, filters and counts only, never names or message text), the row count or draft id, and
ok/error.

## Tables (migration `20261202000100_agent_tools.sql`)

- **`agent_drafts`:** the agent's drafts.
  - `kind` is `quote` or `message`.
  - `status` is `pending_owner`, `approved` or `rejected`.
  - Deleting a lead or customer sets the link to null and keeps the draft.
- **`agent_action_log`:** the call log described above. The rate limit counts its rows.
- **`price_sheet`:** one row per service.
  - `agent_can_quote` is `yes` (the agent may price it), `ask_first` (the default; leave the price
    to the owner) or `no`.
  - It starts empty. Fill it in through the Supabase table editor.

All three tables are owner-only under RLS and closed to anon users, the same as every other ops table.

## Reviewing drafts

Version 1 has no owner screen for drafts. To review them:
1. Open `agent_drafts` in the Supabase table editor, filtered to `status = pending_owner`.
2. Read the draft's `payload`.
3. Send or quote it yourself in the app.
4. Set `status` to `approved` or `rejected` and fill in `decided_at`.

Showing drafts in `/admin/inbox` is a planned follow-up.

## Setup

1. Generate a token with `openssl rand -hex 32`.
2. In Vercel, under Settings → Environment Variables, set `EOD_MCP_TOKEN` (Production; add Preview
   too if you test against a preview deployment), then redeploy.
3. Apply the migration (`supabase/migrations/20261202000100_agent_tools.sql`).
4. Add the server to the agent's `config.yaml`, with the same token in the agent's environment:
   ```yaml
   mcp_servers:
     eodlawns:
       url: "https://www.eodlawns.com/api/mcp"
       headers:
         Authorization: "Bearer ${EOD_MCP_TOKEN}"
   ```
5. Check the endpoint against a dev server or preview:
   `EOD_MCP_TOKEN=... MCP_URL=<url>/api/mcp npm run mcp:smoke`. This calls every read tool and saves
   no drafts.
