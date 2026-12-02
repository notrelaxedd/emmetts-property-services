# Environment variables

Where each variable lives: **Vercel** (the Next.js site, Settings → Environment Variables), **Fleet** (each Debian
box's `/etc/fleet/<role>.env`, see `fleet/README.md`), or **Local** (`.env.local`, git-ignored). Never prefix a secret
with `NEXT_PUBLIC_`; never commit one.

| Variable | Vercel | Fleet | Required | Purpose |
| --- | :-: | :-: | :-: | --- |
| `NEXT_PUBLIC_SITE_URL` | ✓ | — | prod | Canonical site URL (`https://…`). Used for links in emails, Stripe redirects, sitemap, and the flyer workers' QR codes. Falls back to `VERCEL_PROJECT_PRODUCTION_URL`. |
| `SITE_URL` | — | ✓ | ✓ | Same value, for the workers (they never read `NEXT_PUBLIC_*`). |
| `NEXT_PUBLIC_SUPABASE_URL` | ✓ | — | ✓ | Supabase project URL (browser + server cookie client). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✓ | — | ✓ | Supabase anon key. Safe in the browser; RLS does the gating. |
| `SUPABASE_URL` | ✓ | ✓ | ✓ | Supabase project URL for the service-role client. |
| `SUPABASE_SERVICE_ROLE_KEY` | ✓ | ✓ | ✓ | **Secret.** Bypasses RLS. Server actions, webhook, workers only. Rotate from Supabase → Settings → API; update Vercel and every box. |
| `ANTHROPIC_API_KEY` | ✓ | ✓ | ✓ | **Secret.** All Claude calls go through `lib/ai/claude.ts`. |
| `ANTHROPIC_MODEL` | ✓ | ✓ | — | Default `claude-sonnet-5-5`. Haiku model ids are refused at startup. |
| `STRIPE_SECRET_KEY` | ✓ | — | ✓ | **Secret.** Use the `sk_test_…` key until the owner approves going live; the code warns loudly on a non-test key. |
| `STRIPE_WEBHOOK_SECRET` | ✓ | — | ✓ | `whsec_…` for `https://www.eodlawns.com/api/stripe/webhook`. `npm run stripe:setup` creates the endpoint with the right events and prints this once (see `docs/STRIPE.md`). Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `charge.refunded`, `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`. |
| `STRIPE_TAX_ENABLED` | ✓ | ✓ | — | `true` turns on Stripe Tax (`automatic_tax`) for new Checkout sessions and invoices; Checkout then also requires a billing address. **Default off: leave unset until Ohio is registered in Stripe Tax** (the setup script checks). Set it on the quotes box too if quote autopilot is on: autopilot sends create the Checkout session / invoice there. |
| `STRIPE_TAX_CODE` | ✓ | ✓ | — | **TODO [TAX CODE — owner picks]:** `txcd_…` product tax code put on every line. `npm run stripe:setup` prints the candidates (landscaping / lawn / garden / snow); pick one with your accountant. Unset = omitted, so Stripe uses the account's default tax code. Never guess one. |
| `EMAIL_PROVIDER` | ✓ | ✓ | — | `log` (default, prints instead of sending) · `resend` · `postmark` · `smtp` (TODO). **[EMAIL PROVIDER — ask owner]** |
| `EMAIL_FROM` | ✓ | ✓ | with provider | Sending address, e.g. `Emmett's Property Services <hello@…>`. **[sending domain — ask owner]** |
| `RESEND_API_KEY` / `POSTMARK_SERVER_TOKEN` | ✓ | ✓ | with provider | Provider credential. |
| `SMS_PROVIDER` | ✓ | ✓ | — | `log` only in v1. **[SMS provider — ask owner]** Texts go only to `sms_opt_in` customers. |
| `GEOCODER` | ✓ | ✓ | — | `none` (default) · `census` (US Census Bureau: free, no key, US addresses) · `nominatim` · `google` · `mapbox`. |
| `GEOCODER_API_KEY` | ✓ | ✓ | google/mapbox | Geocoder credential. |
| `GEOCODER_USER_AGENT` | — | ✓ | — | Nominatim requires a contact string. |
| `PARCEL_SOURCE` | — | ✓ | — | `none` (default) · `cuyahoga_gis` (county tax-parcel layer at `PARCEL_GIS_URL`; fills `parcel_id` + `lot_acres` from the customer's coordinates). `regrid` is a stub. |
| `PARCEL_GIS_URL` | — | ✓ | cuyahoga_gis | ArcGIS layer URL ending in `/FeatureServer/<n>` or `/MapServer/<n>`. See "Finding the parcel layer" below. |
| `PARCEL_GIS_ID_FIELD` / `PARCEL_GIS_ACRES_FIELD` / `PARCEL_GIS_SQFT_FIELD` | — | ✓ | — | Override the auto-detected attribute names (PIN; acres; or square feet, divided by 43,560). |
| `NWS_USER_AGENT` | — | ✓ | — | api.weather.gov requires an identifying User-Agent with a contact email. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | ✓ | — | — | Cloudflare Turnstile on the quote form (widget renders only when set). |
| `TURNSTILE_SECRET_KEY` | ✓ | — | with site key | Server-side Turnstile verification. Honeypot + rate limit are always on. |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | ✓ | — | — | Address autocomplete on the quote form (Google Places). Public by design: a **browser-restricted** key, not a secret. Google Cloud: Maps Platform → enable **Places API (New)** + **Maps JavaScript API**; key restricted to HTTP referrers `https://www.eodlawns.com/*` and `https://*.vercel.app/*`, and to those two APIs. Unset = plain text box; the server still geocodes via `GEOCODER`. |
| `BUSINESS_NAME` | ✓ | ✓ | — | Email header/footer name. Defaults to Emmett's Property Services. |
| `REVIEW_URL` | — | ✓ | — | Google review link used in review-request drafts (TODO until the owner supplies it). |
| `FLEET_ROLE` | — | ✓ | ✓ | `ads` · `quotes` · `scheduler` · `followup` · `host`. One per box. |
| `FLEET_NAME` | — | ✓ | — | Worker display name on the Fleet panel. Defaults to `<role>-<hostname>`. |
| `FLEET_ROOT` | — | ✓ | — | Install directory (default `/opt/fleet`), used for the version stamp. |
| `CRON_SECRET` | ✓ | — | ✓ | **Secret.** Vercel sends it as `Authorization: Bearer <CRON_SECRET>` to `/api/cron/canvass-summary` (the nightly canvass digest); the route returns 401 without it. Any long random string; Vercel → Settings → Environment Variables. |
| `EOD_MCP_TOKEN` | ✓ | — | — | **Secret.** Bearer token for `/api/mcp`, the agent tools endpoint (read data + save drafts; see `docs/AGENT_TOOLS.md`). The agent sends `Authorization: Bearer <EOD_MCP_TOKEN>`. At least 32 characters: `openssl rand -hex 32`. Unset or shorter = the endpoint answers 503 and does nothing. Rotate by setting a new value and redeploying, then updating the agent. |
| `CENSUS_API_KEY` | ✓ | — | — | api.census.gov key for the ACS block-group pulls (Canvass tab). Optional: the API works without one at a lower rate limit. Free from <https://api.census.gov/data/key_signup.html>. |
| `CANVASS_PARCEL_LAYER_URL` | ✓ | — | — | Overrides the Cuyahoga County parcel layer the Canvass tab pulls from (default `https://gis.cuyahogacounty.gov/server/rest/services/Open_Data_Parcels/MapServer/1`, the non-Cleveland combined parcels). Set it if the county moves the service. Field names are discovered at runtime (Canvass → Settings → Refresh from county). |
| `NEXT_PUBLIC_SATELLITE_TILE_URL` | ✓ | — | — | Satellite tile template for the Canvass maps (`{z}/{x}/{y}` placeholders). Default: Esri World Imagery. Public by design (a tile URL, not a secret). |

## Finding the parcel layer

The lookup is an ArcGIS point-in-polygon query: the customer's lat/lng (from `GEOCODER`, or the address
autocomplete) against the county's tax-parcel polygons. If the point misses every parcel (a street-side geocode),
it retries within 20 m and accepts the result only when exactly one parcel is that close. Anything else leaves the
lot size for the owner. Failures are logged as `parcel lookup failed` and never block a quote.

Cuyahoga County's layer (checked 2026-10-22: layer 0 "Parcel Fabric Taxparcels", PIN `parcel_id`, size
`parcel_acreage`, both auto-detected):

```
PARCEL_GIS_URL=https://gis.cuyahogacounty.gov/server/rest/services/CCFO/Parcel_Fabric_Taxparcels/FeatureServer/0
```

If the county moves it, the service list is at `https://gis.cuyahogacounty.gov/server/rest/services?f=json`. Check a
candidate from any machine with internet, using a Rocky River point:

```bash
URL='https://…/FeatureServer/0'
curl -s "$URL?f=json" | grep -o '"name":"[^"]*"' | head -60          # field names
curl -s "$URL/query?f=json&geometry=-81.8396,41.4756&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false"
```

The second command should return one feature whose attributes include a PIN and an acreage or square-footage
field. Auto-detected names: PIN `parcelpin` / `parcel_id` / `pin` / `parcelnumb`; acres `calc_acres` / `gis_acres` /
`acres` / `acreage` / `total_acres` / `deeded_acres` / `land_acres`; square feet `calc_sqft` / `land_sqft` / `sqft` /
`square_feet` / `area_sqft`. Set the `PARCEL_GIS_*_FIELD` overrides if the layer uses something else. Do not use a
`Shape__Area` field: its units depend on the layer's projection.

## Business settings that are not env vars

Edited at `/admin/autopilot` → Business settings (the single `settings` row). Unknowns from the plan are left
null and badged **TODO** in the UI until the owner fills them in:

| Setting | Default | Note |
| --- | --- | --- |
| `min_job_price` | null | **[MIN PRICE — ask owner]** |
| `drop_notice_hours` | 24 | Plan default. |
| `ai_monthly_cap` | null (no cap) | **[CAP $ — ask owner]**. When hit, drafting stops and an `ai_cap` card appears in the inbox. |
| `partner_tree_service_name/email` | null | **[PARTNER — ask owner]** for referrals. |
| `default_wage` / `margin` / card fees | 15 / 0.50 / 2.9 % + $0.30 | From the plan. |
| `autopilot` | all off | Per approval kind. |
| `invoice_days_until_due` | 7 | Default net terms for **Send as invoice** on a quote (the owner can change it per invoice). |

## Local development

```bash
cp .env.example .env.local           # fill in Supabase + Anthropic (+ Stripe test keys)
npm run dev                          # http://localhost:3000
npm run test                         # unit tests (vitest)
npm run test:db                      # migrations + RLS against local Postgres (see supabase/README.md)
stripe listen --forward-to localhost:3000/api/stripe/webhook   # copy the whsec into STRIPE_WEBHOOK_SECRET
STRIPE_SECRET_KEY=sk_test_… npm run stripe:setup -- --site https://www.eodlawns.com   # production webhook + Stripe Tax check
FLEET_ROLE=host npm run fleet        # run one worker locally
```
