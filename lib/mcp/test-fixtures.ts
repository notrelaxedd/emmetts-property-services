/**
 * Test fixtures for the agent tools: a small business with secrets planted in every column the tools
 * must never return, so tests can assert none of them leak.
 */
import { fakeDb, type FakeTables } from "@/lib/ops/test-utils";
import { SNOW_SETTINGS_ID } from "@/lib/db/types";

export const SECRETS = {
  email: "maria.secret@example.com",
  stripeCustomer: "cus_SECRET123",
  unsubscribe: "unsub-token-SECRET",
  checkout: "cs_test_SECRET",
  invoiceUrl: "https://invoice.stripe.com/i/SECRET",
  respondToken: "respond-token-SECRET",
  hourlyRate: 987.65,
  profit: 4242.42,
  aiSummary: "OWNER ONLY ai summary SECRET",
  partnerNote: "partner note SECRET",
  photo: "lead-photos/SECRET.jpg",
};

export const ID = {
  maria: "11111111-1111-4111-8111-111111111111",
  bob: "22222222-2222-4222-8222-222222222222",
  leadMaria: "33333333-3333-4333-8333-333333333333",
  leadBob: "44444444-4444-4444-8444-444444444444",
  quoteMaria: "55555555-5555-4555-8555-555555555555",
  jobMaria: "66666666-6666-4666-8666-666666666666",
  crewA: "77777777-7777-4777-8777-777777777777",
  crewGone: "88888888-8888-4888-8888-888888888888",
  svcMow: "99999999-9999-4999-8999-999999999999",
  svcLeaves: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  snowMaria: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  missing: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
};

/** "Now" for every test: Tue 2026-12-01 15:00 UTC (10:00 in New York). */
export const NOW = new Date("2026-12-01T15:00:00Z");

export function fixtureTables(): FakeTables {
  return {
    services: [
      { id: ID.svcMow, name: "Weekly Mowing", slug: "lawn-mowing" },
      { id: ID.svcLeaves, name: "Leaf Removal", slug: "leaf-removal" },
    ],
    customers: [
      {
        id: ID.maria,
        created_at: "2026-10-01T12:00:00Z",
        name: "Maria Lopez",
        email: SECRETS.email,
        phone: "(440) 555-0101",
        address: "19000 Detroit Rd, Rocky River, OH",
        notes: "Gate code 1234",
        unsubscribe_token: SECRETS.unsubscribe,
        stripe_customer_id: SECRETS.stripeCustomer,
        lat: 41.4,
        lng: -81.8,
      },
      {
        id: ID.bob,
        created_at: "2026-11-20T12:00:00Z",
        name: "Bob Smith",
        email: null,
        phone: null,
        address: "1 Main St, Lakewood, OH",
        notes: null,
        unsubscribe_token: "unsub-bob-SECRET",
        stripe_customer_id: null,
      },
    ],
    leads: [
      {
        id: ID.leadMaria,
        created_at: "2026-10-01T12:00:00Z",
        customer_id: ID.maria,
        source: "door",
        status: "quoted",
        requested_service_ids: [ID.svcLeaves],
        custom_request: null,
        preferred_days: [2],
        door_rep: "Caden",
        utm: { source: "door", medium: "rep", content: "wants 2026-10-15" },
        photo_paths: [SECRETS.photo],
      },
      {
        id: ID.leadBob,
        created_at: "2026-11-28T12:00:00Z",
        customer_id: ID.bob,
        source: "web",
        status: "new",
        requested_service_ids: [ID.svcMow],
        custom_request: "Also the side yard",
        preferred_days: [],
        door_rep: null,
        utm: {},
        photo_paths: [],
      },
    ],
    quotes: [
      {
        id: ID.quoteMaria,
        created_at: "2026-10-02T12:00:00Z",
        lead_id: ID.leadMaria,
        customer_id: ID.maria,
        status: "accepted",
        price_total: 240,
        labor_total: 90,
        profit_total: SECRETS.profit,
        margin: 0.5,
        wage: 15,
        stripe_checkout_id: SECRETS.checkout,
        stripe_invoice_url: SECRETS.invoiceUrl,
        payment_method: "stripe",
        sent_at: "2026-10-03T12:00:00Z",
        accepted_at: "2026-10-04T12:00:00Z",
        paid_at: "2026-10-20T12:00:00Z",
        expires_at: null,
      },
    ],
    quote_items: [
      { quote_id: ID.quoteMaria, description: "Leaf Removal", price: 240, status: "priced", sort_order: 0, ai_summary: { summary: SECRETS.aiSummary } as never, partner_note: SECRETS.partnerNote },
      { quote_id: ID.quoteMaria, description: "Tree removal (referred)", price: null, status: "referred", sort_order: 1 },
    ],
    jobs: [
      {
        id: ID.jobMaria,
        created_at: "2026-10-04T12:00:00Z",
        quote_id: ID.quoteMaria,
        customer_id: ID.maria,
        status: "booked",
        start_at: "2026-12-03T14:00:00Z",
        end_at: "2026-12-03T17:00:00Z",
        est_minutes: 180,
        crew_size: 2,
        weather_hold: false,
        owners_working: false,
        notes: "Back yard first",
        paid: true,
        paid_at: "2026-10-20T12:00:00Z",
        profit_override: SECRETS.profit,
        completed_at: null,
      },
    ],
    job_assignments: [
      { job_id: ID.jobMaria, crew_id: ID.crewA, status: "accepted", respond_token: SECRETS.respondToken },
      { job_id: ID.jobMaria, crew_id: ID.crewGone, status: "declined", respond_token: "respond-2-SECRET" },
    ],
    profiles: [
      { id: ID.crewA, role: "crew", name: "Alex Crew", email: "alex.SECRET@example.com", phone: "440-555-9999", hourly_rate: SECRETS.hourlyRate, paused: false, max_hours_week: 30, removed_at: null },
      { id: ID.crewGone, role: "crew", name: "Gone Crew", hourly_rate: 15, paused: false, max_hours_week: 40, removed_at: "2026-11-01T00:00:00Z" },
      { id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", role: "owner", name: "Owner", hourly_rate: 0, paused: false, max_hours_week: 40, removed_at: null },
    ],
    crew_availability: [
      { crew_id: ID.crewA, weekday: 3, start_time: "13:00", end_time: "17:00" },
      { crew_id: ID.crewA, weekday: 3, start_time: "08:00", end_time: "11:00" },
    ],
    crew_exceptions: [
      { crew_id: ID.crewA, date_from: "2026-12-10", date_to: "2026-12-12", start_time: null, end_time: null, kind: "off", status: "approved", note: "Trip" },
      { crew_id: ID.crewA, date_from: "2026-11-01", date_to: "2026-11-02", start_time: null, end_time: null, kind: "off", status: "approved", note: "Old" },
    ],
    customer_interactions: [
      { customer_id: ID.maria, talked_on: "2026-11-25", category: "Snow plowing", price: 40, notes: "Wants per push", follow_up_on: null, status: "open" },
    ],
    messages: [
      // What lib/ops/handlers/quote.ts really stores: the pay link and the Stripe invoice URL as the body.
      { customer_id: ID.maria, created_at: "2026-10-03T12:00:00Z", channel: "email", kind: "quote", status: "sent", subject: "Your quote", body: "Hi Maria\n\nPay securely online: https://www.eodlawns.com/quote/pay/abc", sent_at: "2026-10-03T12:00:00Z" },
      { customer_id: ID.maria, created_at: "2026-10-03T13:00:00Z", channel: "email", kind: "quote", status: "sent", subject: "Stripe invoice for $240", body: SECRETS.invoiceUrl, sent_at: null },
      { customer_id: ID.maria, created_at: "2026-10-05T12:00:00Z", channel: "email", kind: "custom", status: "sent", subject: "Thanks!", body: "Thanks Maria. Leave us a review: https://g.page/r/xyz", sent_at: "2026-10-05T12:00:00Z" },
    ],
    snow_settings: [{ id: SNOW_SETTINGS_ID, default_per_push: 35 }],
    snow_customers: [{ id: ID.snowMaria, customer_id: ID.maria, plan: "per_push", per_push_price: 45, active: true, notes: "Long drive", pay_method: "card" }],
    snow_pushes: [
      { snow_customer_id: ID.snowMaria, pushed_at: "2026-11-30T11:00:00Z", price: 45 },
      { snow_customer_id: ID.snowMaria, pushed_at: "2026-11-15T11:00:00Z", price: null },
      { snow_customer_id: ID.snowMaria, pushed_at: "2026-10-31T11:00:00Z", price: 45 },
    ],
    mow_customers: [],
    price_sheet: [],
    agent_drafts: [],
    agent_action_log: [],
  };
}

export const fixtureDb = (extra: FakeTables = {}) => fakeDb({ ...fixtureTables(), ...extra }, { now: () => NOW.toISOString() });
