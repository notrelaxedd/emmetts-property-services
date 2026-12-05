/**
 * Database contract. The SQL in `supabase/migrations/` MUST match these shapes exactly, and every
 * piece of app, worker and test code imports its row types from here. If you change a column,
 * change it here and in a new migration in the same commit.
 *
 * Conventions: every table has `id uuid pk`, `created_at timestamptz`, `updated_at timestamptz`
 * (auto-bumped by trigger). Money is `numeric` in Postgres and arrives as a `number` through
 * supabase-js (we cast in SQL views / selects where precision matters). Times are ISO strings.
 */

import type {
  CanvassSummaryContent,
  GeoFeatureCollection,
  KnockWeather,
  ParcelFieldMap,
  ParcelGeom,
  PriorWindow,
  ScoreWeights,
  SeasonMap,
  TierBounds,
  TierTable,
} from "../canvass/types";

// ---------- Enums (Postgres enum types with the same names) ----------

export type Role = "owner" | "crew";
export type LeadStatus = "new" | "quoting" | "quoted" | "won" | "lost" | "spam";
export type QuoteStatus = "draft" | "needs_owner" | "sent" | "accepted" | "expired" | "declined";
/** How a quote was paid: Stripe (Checkout or invoice), or cash / check recorded by the owner. */
export type PaymentMethod = "stripe" | "cash" | "check";
export type QuoteItemStatus = "auto" | "needs_owner" | "priced" | "referred" | "declined";
export type JobStatus =
  | "unscheduled"
  | "proposed"
  | "crew_confirmed"
  | "booked"
  | "in_progress"
  | "done"
  | "cancelled";
export type AssignmentStatus =
  | "offered"
  | "accepted"
  | "declined"
  | "swap_offered"
  | "drop_requested"
  | "dropped";
export type ExceptionKind = "off" | "extra";
export type ExceptionStatus = "pending" | "approved" | "declined";
export type ApprovalKind =
  | "ad"
  | "quote"
  | "custom_item"
  | "booking"
  | "followup"
  | "crew_change"
  | "drop"
  | "weather_hold"
  | "ai_cap";
export type ApprovalStatus = "pending" | "approved" | "edited" | "rejected";
export type AdChannel = "facebook" | "instagram" | "nextdoor";
export type AdStatus = "draft" | "approved" | "posted";
export type MessageChannel = "email" | "sms";
export type MessageKind =
  | "quote"
  | "confirmation"
  | "reminder"
  | "review"
  | "snow"
  | "referral"
  | "decline"
  | "custom";
export type MessageStatus = "draft" | "queued" | "sent" | "failed" | "cancelled";
export type FleetRole = "ads" | "quotes" | "scheduler" | "followup" | "host";
export type FleetTaskType =
  | "quote"
  | "schedule"
  | "ad_draft"
  | "followup_review"
  | "followup_reminder"
  | "weather_watch"
  | "send_message"
  | "custom_summary";
export type FleetTaskStatus = "queued" | "running" | "done" | "failed";
/** Canvass: what happened at the door. */
export type KnockOutcome =
  | "no_answer"
  | "not_interested"
  | "quote_given"
  | "booked"
  | "call_back"
  | "no_soliciting"
  | "do_not_return"
  | "has_service";
/** Canvass: `hanger_events.event`. Named `…Kind` because `HangerEvent` is the row type. */
export type HangerEventKind = "scan" | "booking";
/** Canvass: when the crew observed the household is usually home. */
export type HomePattern = "home_weekdays" | "evenings_only" | "weekends_only" | "unknown";
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday, matches JS Date#getDay()

// ---------- JSON column shapes ----------

/** `services.minutes_rule` — how long a service takes. All numbers are minutes. */
export type MinutesRule = {
  /** Minutes for any lot, before per-acre scaling. */
  base: number;
  /** Extra minutes per acre of lot. */
  per_acre: number;
  /** Multipliers by tree cover level (1.0 = none). */
  tree_cover: { none: number; light: number; medium: number; heavy: number };
};
export type TreeCover = keyof MinutesRule["tree_cover"];

/** `settings.autopilot` — per approval kind. All false by default. */
export type AutopilotRules = {
  ad: { enabled: boolean };
  /** Auto-send quotes whose total is at or under `max_total`. */
  quote: { enabled: boolean; max_total: number | null };
  custom_item: { enabled: boolean };
  booking: { enabled: boolean };
  followup: { enabled: boolean };
  crew_change: { enabled: boolean };
  drop: { enabled: boolean };
  weather_hold: { enabled: boolean };
};

/** `ads.targeting` */
export type AdTargeting = {
  radius_miles?: number;
  center?: { lat: number; lng: number };
  cities?: string[];
  age_min?: number;
  age_max?: number;
  interests?: string[];
};

/** `leads.utm` */
export type Utm = {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
};

/** `fleet_tasks.payload` by `type` (loosely typed; workers validate with zod). */
export type FleetTaskPayload = Record<string, unknown>;

// ---------- Rows ----------

type Base = { id: string; created_at: string; updated_at: string };

export type Profile = Base & {
  user_id: string;
  role: Role;
  name: string;
  email: string | null;
  phone: string | null;
  max_hours_week: number;
  paused: boolean;
  hourly_rate: number;
  /** Soft-removed by the owner (hidden, unschedulable, login banned); null = active. */
  removed_at: string | null;
  /** Home base for drive-time estimates. */
  lat: number | null;
  lng: number | null;
};

export type Service = Base & {
  /** Stable key; matches `lib/services.ts` slugs where the site has a card for it. */
  slug: string;
  name: string;
  active: boolean;
  auto_quote: boolean;
  default_crew_size: number;
  minutes_rule: MinutesRule;
  seasonal: "spring-summer" | "fall" | "winter" | "all";
  sort_order: number;
  /** false = hidden from the reps' list on /door. */
  door_enabled: boolean;
  /** Price quoted at the door by lawn size. A missing size = "Quote on site". */
  door_prices: DoorPrices;
};

export type DoorSize = "small" | "medium" | "large" | "xl";
export type DoorPrices = Partial<Record<DoorSize, number>>;

/** `door_settings.hours`: weekday ("0" = Sunday) → local "HH:MM" window. No key = closed. */
export type DoorHours = Partial<Record<string, { start: string; end: string }>>;

/** Single row: when reps may book on /door. */
export type DoorSettings = Base & {
  hours: DoorHours;
  /** Minutes between pickable start times. */
  slot_step: number;
  days_ahead: number;
};

/** A door on /door that did not end in a booking. */
export type DoorKnock = Base & {
  sales_rep_id: string | null;
  outcome: "no_answer" | "no_sale";
  address: string | null;
  step: number;
};

export type Customer = Base & {
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  parcel_id: string | null;
  lot_acres: number | null;
  tree_cover: TreeCover | null;
  email_opt_in: boolean;
  sms_opt_in: boolean;
  snow_list: boolean;
  notes: string | null;
  /** Token used in unsubscribe links. */
  unsubscribe_token: string;
  /** Stripe Customer (`cus_…`) used for invoices; found by email or created on the first invoice. */
  stripe_customer_id: string | null;  /** Team member (profiles.id) who talks to this customer. Null = nobody assigned yet. */
  communicator_id: string | null;
};

/** Price log: where a hand-logged conversation stands. */
export type InteractionStatus = "open" | "booked" | "passed";

/** A conversation the owner logged by hand (the price log on the Customers page). */
export type CustomerInteraction = Base & {
  customer_id: string;
  /** Local "YYYY-MM-DD" the conversation happened. */
  talked_on: string;
  /** What it was about, free text ("Leaves", "Snow plowing"). */
  category: string;
  /** The price given, in dollars. Null when no price came up. */
  price: number | null;
  notes: string | null;
  /** Local "YYYY-MM-DD" to follow up by. */
  follow_up_on: string | null;
  status: InteractionStatus;
};

export type Lead = Base & {
  customer_id: string;
  source: string;
  utm: Utm;
  requested_service_ids: string[];
  custom_request: string | null;
  /** Storage object paths inside the private `lead-photos` bucket. */
  photo_paths: string[];
  preferred_days: Weekday[];
  status: LeadStatus;
  /** Flyer worker whose flyer brought this lead in (QR link, or set by the owner). */
  flyer_worker_id: string | null;
  /** Sales rep who booked this lead on /door, as typed (null for other sources). */
  door_rep: string | null;
  /** Sales rep (sales_reps) who booked this lead on /door. */
  sales_rep_id: string | null;
};

export type Quote = Base & {
  lead_id: string;
  customer_id: string;
  status: QuoteStatus;
  price_total: number;
  labor_total: number;
  fee_total: number;
  profit_total: number;
  margin: number;
  wage: number;
  stripe_checkout_id: string | null;
  stripe_checkout_url: string | null;
  stripe_payment_intent_id: string | null;
  /** Latest Stripe invoice (`in_…`) when the quote was sent as an invoice instead of a Checkout link. */
  stripe_invoice_id: string | null;
  /** Hosted invoice page while that invoice is the live way to pay; cleared when it is voided by us. */
  stripe_invoice_url: string | null;
  /**
   * How the customer said they would pay when the owner confirmed the quote by phone (`stripe` = card
   * link emailed after the job). Updated if the payment that lands differs. Cash / check carry no card fee.
   */
  payment_method: PaymentMethod | null;
  sent_at: string | null;
  /** When the customer agreed to the quote (confirmed by phone, or paid). */
  accepted_at: string | null;
  /** When the money was received (Stripe webhook, or cash / check recorded by the owner). Null until then. */
  paid_at: string | null;
  expires_at: string | null;
  /** Short "why" from the quotes worker, shown on the approval card. */
  rationale: string | null;
};

export type QuoteItem = Base & {
  quote_id: string;
  service_id: string | null;
  description: string;
  is_custom: boolean;
  crew_size: number;
  est_hours: number;
  price: number | null;
  status: QuoteItemStatus;
  partner_note: string | null;
  /** Claude's summary + suggested range for custom items (owner-only, never sent). */
  ai_summary: {
    summary: string;
    crew_size: number;
    hours_min: number;
    hours_max: number;
    price_min: number;
    price_max: number;
  } | null;
  sort_order: number;
};

export type Job = Base & {
  quote_id: string | null;
  customer_id: string;
  status: JobStatus;
  start_at: string | null;
  end_at: string | null;
  est_minutes: number;
  crew_size: number;
  paid: boolean;
  weather_hold: boolean;
  /** Set once the job is paid; the scheduler orders by this. */
  paid_at: string | null;
  deadline: string | null;
  /** From the scheduler: why this slot. Shown on the booking approval card. */
  schedule_reason: string | null;
  /**
   * Durable "re-look at this job" mark (`ResolveReason` in lib/ops/jobs.ts: drop / declined /
   * crew_change / weather_hold). The scheduler picks up every marked job on its next run and clears it.
   */
  resolve_reason: string | null;
  /** Owner decision stands (rejected slot, card marked handled): the scheduler leaves the job alone. */
  owner_hold: boolean;
  /** Local "YYYY-MM-DD" a weather-held job was taken off; kept closed until the job is re-proposed. */
  weather_hold_date: string | null;
  actual_minutes: number | null;
  started_at: string | null;
  completed_at: string | null;
  completion_photo_paths: string[];
  notes: string | null;
  /** Owner-set profit for a done job (Money page); null = price − card fee − labor. */
  profit_override: number | null;
  /** The owners do the work themselves: no crew pay is estimated, so the job is pure take-home. */
  owners_working: boolean;
};

export type JobAssignment = Base & {
  job_id: string;
  crew_id: string;
  status: AssignmentStatus;
  responded_at: string | null;
  /**
   * Swap rows: `{ crew_id: <candidate being offered the job>, status: "swap_offered",
   * swap_to_crew_id: <holder handing it over> }`. A swap row does not hold the candidate's time;
   * the holder keeps their own `accepted` row until a candidate accepts.
   */
  swap_to_crew_id: string | null;
  /** Random token in the crew availability email: the Available / Can't links work without a login. */
  respond_token: string;
  /** When the availability email for this offer went out (null = not emailed). */
  notified_at: string | null;
};

export type OwnerWindow = Base & {
  weekday: Weekday;
  start_time: string; // "08:00"
  end_time: string; // "17:00"
};

export type OwnerException = Base & {
  date: string; // YYYY-MM-DD
  closed: boolean;
  start_time: string | null;
  end_time: string | null;
  note: string | null;
};

export type CrewAvailability = Base & {
  crew_id: string;
  weekday: Weekday;
  start_time: string;
  end_time: string;
};

export type CrewException = Base & {
  crew_id: string;
  date_from: string;
  date_to: string;
  start_time: string | null;
  end_time: string | null;
  kind: ExceptionKind;
  status: ExceptionStatus;
  note: string | null;
};

export type Approval = Base & {
  kind: ApprovalKind;
  ref_table: string;
  ref_id: string;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  created_by: string;
  decided_at: string | null;
  decided_by: string | null;
  /** Owner's edits / rejection note. */
  decision_note: string | null;
  title: string;
  summary: string | null;
};

export type Ad = Base & {
  channel: AdChannel;
  headline: string;
  body: string;
  cta: string | null;
  image_path: string | null;
  targeting: AdTargeting;
  utm_code: string;
  status: AdStatus;
  season: string | null;
  offer: string | null;
  topic: string | null;
  angle: string | null;
  posted_at: string | null;
};

export type Message = Base & {
  customer_id: string;
  job_id: string | null;
  quote_id: string | null;
  channel: MessageChannel;
  kind: MessageKind;
  subject: string | null;
  body: string;
  status: MessageStatus;
  sent_at: string | null;
  error: string | null;
  provider_id: string | null;
};

export type Payout = Base & {
  crew_id: string;
  job_id: string;
  hours: number;
  rate: number;
  amount: number;
  paid_cash_at: string | null;
};

/** Someone paid per flyer handed out. No sign-in; `code` is their QR link (/f/<code>). */
/** A server-action POST to a public page, logged by middleware (see migration 20261117000200). */
export type ActionRequest = Base & {
  path: string;
  action_id: string;
  ip: string | null;
  user_agent: string | null;
  referer: string | null;
  country: string | null;
  region: string | null;
  city: string | null;
};

/** One press of Submit on /quote, written before anything else can fail (see migration 20261117000100). */
export type QuoteSubmissionOutcome = "received" | "saved" | "rejected" | "failed";
export type QuoteSubmission = Base & {
  via: "action" | "api";
  client_key: string | null;
  ip: string | null;
  user_agent: string | null;
  outcome: QuoteSubmissionOutcome;
  reason: string | null;
  name: string;
  email: string;
  phone: string;
  address: string;
  form: Record<string, unknown>;
  lead_id: string | null;
  dismissed_at: string | null;
};

export type FlyerWorker = Base & {
  name: string;
  phone: string | null;
  code: string;
  rate_per_flyer: number;
  removed_at: string | null;
};

/** Flyers handed to a flyer worker. `amount` is generated: round(flyer_count * rate, 2). */
export type FlyerBatch = Base & {
  flyer_worker_id: string;
  handed_out_on: string;
  flyer_count: number;
  rate: number;
  amount: number;
  area: string | null;
  paid_at: string | null;
};

/** One QR scan. `visitor` is a truncated hash of ip + user agent. */
/** Door-to-door sales rep. No sign-in; picked from the dropdown on /door. */
export type SalesRep = Base & {
  name: string;
  phone: string | null;
  /** 0.20 = 20% of each job they sell. */
  commission_rate: number;
  removed_at: string | null;
  /** The admin (owner profile) this rep is; null for a door-only rep. Admins get a rep row automatically. */
  profile_id: string | null;
};

export type CommissionMethod = "cash" | "venmo" | "zelle" | "check" | "other";

/** Commission paid to a rep for one job. No row for a job = not paid yet. */
export type CommissionPayout = Base & {
  sales_rep_id: string;
  job_id: string | null;
  customer_label: string;
  rate: number;
  job_amount: number;
  amount: number;
  method: CommissionMethod;
  note: string | null;
  paid_at: string;
};

export type FlyerScan = Base & {
  flyer_worker_id: string;
  visitor: string;
};

export type Expense = Base & {
  date: string;
  category: string;
  amount: number;
  note: string | null;
};

/** One CSV statement uploaded on /admin/books. */
export type BankImport = Base & {
  filename: string;
  row_count: number;
  new_count: number;
  imported_by: string | null;
};

export type BankLineStatus = "new" | "matched" | "set_aside";
export type BankSetAside = "crew_pay" | "personal" | "transfer" | "other";

/** One line on a bank statement. `amount` > 0 is money in, < 0 is money out. */
export type BankTransaction = Base & {
  import_id: string | null;
  date: string;
  description: string;
  amount: number;
  fingerprint: string;
  status: BankLineStatus;
  set_aside_as: BankSetAside | null;
  /** "auto" for a sure match made on import, otherwise who checked it. */
  matched_by: string | null;
  matched_at: string | null;
};

/** What a bank line was checked against: a paid quote (`payment`) or an expense. */
export type BankMatch = Base & {
  transaction_id: string;
  kind: "payment" | "expense";
  ref_id: string;
  amount: number;
};

export type AiUsage = Base & {
  task: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  est_cost: number;
  worker: string | null;
};

export type Settings = Base & {
  /** Single row; id is always `00000000-0000-0000-0000-000000000001`. */
  ai_monthly_cap: number | null;
  default_wage: number;
  margin: number;
  min_job_price: number | null;
  card_fee_pct: number;
  card_fee_fixed: number;
  drop_notice_hours: number;
  autopilot: AutopilotRules;
  quote_valid_days: number;
  /** Default net terms for "Send as invoice" (Stripe `days_until_due`). */
  invoice_days_until_due: number;
  /** True: the scheduler places new jobs by itself. False (default): the owner drags them onto the calendar. */
  auto_schedule: boolean;
  /** Service-area centre for weather + distance. */
  base_lat: number | null;
  base_lng: number | null;
  /** Map tab: where a day's route can start from. */
  route_starts: RouteStart[];
  partner_tree_service_name: string | null;
  partner_tree_service_email: string | null;
};

export type RouteStartKey = "school" | "home" | "emmett";
/** A saved start point for the Map tab's routes. */
export type RouteStart = { key: RouteStartKey; address: string; lat: number; lng: number };

export const SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

export type FleetWorker = Base & {
  name: string;
  role: FleetRole;
  last_heartbeat: string | null;
  cpu: number | null;
  ram: number | null;
  temp_c: number | null;
  current_task: string | null;
  last_error: string | null;
  version: string | null;
};

export type FleetTask = Base & {
  type: FleetTaskType;
  /** Which worker role may claim it. */
  role: FleetRole;
  payload: FleetTaskPayload;
  status: FleetTaskStatus;
  worker: string | null;
  attempts: number;
  max_attempts: number;
  run_after: string;
  started_at: string | null;
  finished_at: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  /** Optional idempotency key, unique when set. */
  dedupe_key: string | null;
};

export type StripeEvent = Base & {
  stripe_event_id: string;
  type: string;
  processed_at: string | null;
  payload: Record<string, unknown>;
};

// ---------- Canvass (door-to-door planning) ----------

/**
 * A county parcel pulled into the Canvass tab. Typed columns feed the planner; `raw` holds the county
 * attributes as fetched. `callback_window` / `home_pattern` / `do_not_knock` come from the crew and the
 * homeowner only and survive re-pulls.
 */
export type Parcel = Base & {
  /** County PIN. */
  parcel_id: string;
  /** Site address as the county gives it. */
  address: string;
  /** Street name without the house number, upper-cased (hanger codes, learned layer grouping). */
  street: string;
  city: string | null;
  /** Two-letter state; county pulls are Ohio. */
  state: string;
  zip: string | null;
  /** Owner name from the county record. Display / greeting only. */
  owner_display: string | null;
  mailing_address: string | null;
  /** County land-use / class code, as text. */
  land_use: string | null;
  lot_sqft: number | null;
  living_sqft: number | null;
  stories: number | null;
  footprint_sqft: number | null;
  year_built: number | null;
  market_value: number | null;
  /** Null = unknown. */
  owner_occupied: boolean | null;
  /** LLC / trust / corp owner: landlord pitch. */
  owner_is_entity: boolean;
  /** GeoJSON Polygon / MultiPolygon in WGS84. */
  geom: ParcelGeom | null;
  centroid_lat: number | null;
  centroid_lng: number | null;
  /** 12-digit Census block group GEOID. */
  block_group_geoid: string | null;
  turf_sqft_est: number | null;
  turf_sqft_traced: number | null;
  /** GeoJSON FeatureCollection of traced lawn polygons. */
  turf_geom: GeoFeatureCollection | null;
  /** What the homeowner said ("weekdays after 5"). Overrides every model. */
  callback_window: string | null;
  home_pattern: HomePattern | null;
  /** Respected forever once set: never in a route or plan. */
  do_not_knock: boolean;
  do_not_knock_reason: string | null;
  customer_id: string | null;
  /** County attributes as fetched (object). */
  raw: Record<string, unknown>;
  fetched_at: string;
};

/** Census ACS 5-year aggregates for one block group, plus the day-one window derived from them. */
export type BlockGroup = Base & {
  geoid: string;
  /** GeoJSON polygon from TIGERweb; null until fetched. */
  geom: ParcelGeom | null;
  /** B23025: not in labor force / total (0..1). */
  pct_not_in_lf: number | null;
  /** B23007: families with own children under 18 where a parent is not in the labor force (0..1). */
  pct_hh_nonworking_parent: number | null;
  /** B01001 (0..1). */
  pct_65_plus: number | null;
  /** B19013, display only. */
  median_hh_income: number | null;
  /** B08302: `{ "<bucket label>": count }`. */
  depart_dist: Record<string, number>;
  /** B08303: `{ "<bucket label>": count }`. */
  commute_dist: Record<string, number>;
  prior_window: PriorWindow | null;
  /** e.g. "2023". */
  acs_vintage: string | null;
  fetched_at: string | null;
};

/** One door knocked. */
export type Knock = Base & {
  parcel_id: string;
  knocked_at: string;
  /** profiles.id of the crew member. */
  knocker_id: string;
  outcome: KnockOutcome;
  pitch_id: string | null;
  lat: number | null;
  lng: number | null;
  weather: KnockWeather | null;
  notes: string | null;
  /** What they said at this knock; also copied onto the parcel. */
  callback_window: string | null;
  home_pattern: HomePattern | null;
  quote_low: number | null;
  quote_high: number | null;
  lead_id: string | null;
  quote_id: string | null;
  /** UUID generated on the phone; unique, so the offline queue can re-send safely. */
  client_id: string | null;
};

/** A script the crew picks at session start. */
export type Pitch = Base & {
  name: string;
  script: string;
  active: boolean;
  sort_order: number;
};

/** One QR code per street printed on door hangers (/h/<code>). */
export type HangerCode = Base & {
  code: string;
  street: string;
  block_group_geoid: string | null;
  active: boolean;
};

/** A scan (hashed visitor) or a booking attributed to a hanger code. */
export type HangerEvent = Base & {
  code: string;
  event: HangerEventKind;
  /** sha256 of ip + user agent (truncated). Scans only. */
  visitor: string | null;
  /** Bookings only. */
  lead_id: string | null;
};

/** A saved "plan my session". */
export type CanvassPlan = Base & {
  /** "YYYY-MM-DD" */
  for_date: string;
  /** "HH:MM" */
  slot_start: string;
  slot_end: string;
  /** parcels.id in walking order. */
  parcel_ids: string[];
  created_by: string | null;
  notes: string | null;
};

/** The nightly AI digest, one per day. */
export type CanvassSummary = Base & {
  /** "YYYY-MM-DD" (the day summarised). */
  for_date: string;
  summary: CanvassSummaryContent;
  model: string | null;
};

export type CanvassSettings = Base & {
  /** Single row; id is always `00000000-0000-0000-0000-000000000001`. */
  hardscape_pct: number;
  /** One price per service per lot-size tier; null = owner has not filled it in (xl null = "Quote on site"). */
  price_tiers: TierTable;
  /** Turf sqft cut-offs between the tiers. */
  tier_bounds: TierBounds;
  /** Estimated crew minutes per service per tier (null = unknown). Owner-only profit check. */
  tier_minutes: TierTable;
  crew_size: number;
  /** Dollars per crew member per hour. */
  pay_rate: number;
  value_tier_enabled: boolean;
  /** 1.0..1.10 */
  value_tier_max: number;
  doors_per_hour: number;
  /** "Near a customer" = within this many houses on the same street. */
  neighbor_n: number;
  /** Houses knocked within this many days are left out of plans. */
  recency_days: number;
  daytime_not_in_lf_threshold: number;
  daytime_nonworking_parent_threshold: number;
  work_hours: number;
  /** Knocks a block group / street needs before the learned window applies. */
  learned_min_knocks: number;
  season_map: SeasonMap;
  residential_land_use_prefixes: string[];
  parcel_field_map: ParcelFieldMap;
  acs_vintage: string;
  /** Season offer printed on hangers; null = default copy. */
  offer_text: string | null;
  /** Multipliers on the four simple-score factors. */
  score_weights: ScoreWeights;
  /** Doors in one Walk Mode route. */
  walk_doors: number;
};

export const CANVASS_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

// ---------- snow removal ----------

/** The DB enum still has the old monthly tiers; every customer is now `per_push`. */
export type SnowPlan = "low" | "medium" | "high" | "per_push";

export type SnowSettings = Base & {
  /** Retired monthly-plan columns, kept in the table but no longer used. */
  low_price: number;
  medium_price: number;
  high_price: number;
  low_pushes: number | null;
  medium_pushes: number | null;
  high_pushes: number | null;
  /** Price per push for customers without their own. */
  default_per_push: number;
  /** "HH:MM:SS": every driveway done by this time. */
  finish_by: string;
  default_minutes: number;
  drive_mph: number;
  trigger_inches: number;
};
export const SNOW_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

// ---------- Website (home page switch + instant quote) ----------
export type WebsiteSettings = Base & {
  home_page: "default" | "snow";
  instant_rates: Record<string, unknown>;
};
export const WEBSITE_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

export type InstantBreakdown = {
  /** Which model measured the property. */
  model: string | null;
  /** True when the measurement was reused from an earlier quote of the same spot. */
  reused: boolean;
  items: Array<{ part: "driveway" | "walkway" | "lawn" | "beds" | "roof" | "bushes"; label: string; amount: number; how: string }>;
  pricing: Array<{
    slug: string;
    name: string;
    price: number | null;
    per: string;
    basis: string | null;
    amount: number | null;
    rate: number | null;
    min: number | null;
    raw: number | null;
    rule: "rate" | "minimum" | "flat" | "no_rate" | "off" | "not_measured" | "nothing_there";
  }>;
};

export type InstantQuoteRow = Base & {
  address: string;
  lat: number;
  lng: number;
  lot_acres: number | null;
  measurements: Record<string, number> | null;
  measured_by: "ai" | "none";
  notes: string | null;
  /** The owner's breakdown: the pieces the model measured and the arithmetic behind each price. Null on older rows. */
  breakdown: InstantBreakdown | null;
  services: string[];
  lines: Array<{ slug: string; name: string; price: number | null; per: string; basis_note: string }>;
  name: string | null;
  phone: string | null;
  lead_id: string | null;
  ip: string | null;
};

export type SnowPayMethod = "cash" | "card" | "check";
export const SNOW_PAY_METHODS: SnowPayMethod[] = ["cash", "card", "check"];

export type SnowCustomer = Base & {
  customer_id: string;
  plan: SnowPlan;
  per_push_price: number | null;
  est_minutes: number | null;
  notes: string | null;
  active: boolean;
  /** How they usually pay; each month's bill starts with it. */
  pay_method: SnowPayMethod | null;
};

/** One customer's bill for one month (`month` = "YYYY-MM-01"). */
export type SnowBill = Base & {
  snow_customer_id: string;
  month: string;
  amount: number;
  pushes: number;
  pay_method: SnowPayMethod | null;
  paid_at: string | null;
};

export type SnowPush = Base & {
  snow_customer_id: string;
  pushed_at: string;
  price: number | null;
  logged_by: string | null;
  note: string | null;
};

/** One stop on a saved route (stored as JSON). */
export type SnowRouteStop = {
  snow_customer_id: string;
  name: string;
  address: string | null;
  truck: number;
  /** ISO times. */
  arrive_at: string;
  done_at: string;
  minutes: number;
};

// ---------- mowing ----------

export type MowFrequency = "weekly" | "biweekly";

export type MowSettings = Base & {
  default_price: number;
  default_minutes: number;
  drive_mph: number;
  /** "HH:MM:SS" route start. */
  start_time: string;
  /** "YYYY-MM-DD"; outside the season nothing is due. Null = no limit. */
  season_start: string | null;
  season_end: string | null;
};
export const MOW_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

export type MowCustomer = Base & {
  customer_id: string;
  frequency: MowFrequency;
  price: number;
  est_minutes: number | null;
  /** "YYYY-MM-DD": the schedule counts weeks from here (biweekly alternates from its week). */
  anchor_date: string;
  /** 0 = Sunday … 6 = Saturday; null = any day. */
  preferred_day: number | null;
  notes: string | null;
  active: boolean;
  pay_method: SnowPayMethod | null;
};

export type MowCut = Base & {
  mow_customer_id: string;
  cut_at: string;
  price: number;
  logged_by: string | null;
  note: string | null;
};

export type MowRoute = Base & {
  run_date: string;
  start_at: string;
  finish_at: string;
  trucks: number;
  stops: SnowRouteStop[];
};

export type MowBill = Base & {
  mow_customer_id: string;
  month: string;
  amount: number;
  cuts: number;
  pay_method: SnowPayMethod | null;
  paid_at: string | null;
};

export type SnowRoute = Base & {
  run_date: string;
  start_at: string;
  finish_at: string;
  trucks: number;
  stops: SnowRouteStop[];
  note: string | null;
};


// ---------- agent tools (/api/mcp) ----------

export type AgentDraftKind = "quote" | "message";
export type AgentDraftStatus = "pending_owner" | "approved" | "rejected";

/** A quote or message the outside agent proposed. Never sent by the system; the owner decides. */
export type AgentDraft = Base & {
  kind: AgentDraftKind;
  /** Set null (not cascaded) when the lead or customer is deleted; payload keeps the details. */
  lead_id: string | null;
  customer_id: string | null;
  payload: Record<string, unknown>;
  status: AgentDraftStatus;
  decided_at: string | null;
};

/** One /api/mcp tool call. input_summary holds ids, filters and counts only, never customer records. */
export type AgentActionLog = Base & {
  tool: string;
  input_summary: Record<string, unknown>;
  row_count: number | null;
  draft_id: string | null;
  ok: boolean;
  /** Short error code when ok = false. */
  error: string | null;
};

export type AgentCanQuote = "yes" | "ask_first" | "no";

/** One row of the owner's price sheet for the agent. Prices are dollars; null = not filled in. */
export type PriceSheetRow = Base & {
  service: string;
  /** What a price is per ("visit", "push", "hour", ...), free text. */
  priced_per: string | null;
  small_price: number | null;
  medium_price: number | null;
  large_price: number | null;
  minimum_charge: number | null;
  addon_price: number | null;
  agent_can_quote: AgentCanQuote;
  notes: string | null;
};

// ---------- supabase-js Database generic ----------

type Table<R> = { Row: R; Insert: Partial<R>; Update: Partial<R>; Relationships: [] };

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile>;
      services: Table<Service>;
      customers: Table<Customer>;
      customer_interactions: Table<CustomerInteraction>;
      leads: Table<Lead>;
      quotes: Table<Quote>;
      quote_items: Table<QuoteItem>;
      jobs: Table<Job>;
      job_assignments: Table<JobAssignment>;
      owner_windows: Table<OwnerWindow>;
      owner_exceptions: Table<OwnerException>;
      crew_availability: Table<CrewAvailability>;
      crew_exceptions: Table<CrewException>;
      approvals: Table<Approval>;
      ads: Table<Ad>;
      messages: Table<Message>;
      payouts: Table<Payout>;
      quote_submissions: Table<QuoteSubmission>;
      action_requests: Table<ActionRequest>;
      flyer_workers: Table<FlyerWorker>;
      flyer_batches: Table<FlyerBatch>;
      flyer_scans: Table<FlyerScan>;
      sales_reps: Table<SalesRep>;
      door_settings: Table<DoorSettings>;
      door_knocks: Table<DoorKnock>;
      commission_payouts: Table<CommissionPayout>;
      expenses: Table<Expense>;
      bank_imports: Table<BankImport>;
      bank_transactions: Table<BankTransaction>;
      bank_matches: Table<BankMatch>;
      ai_usage: Table<AiUsage>;
      settings: Table<Settings>;
      fleet_workers: Table<FleetWorker>;
      fleet_tasks: Table<FleetTask>;
      stripe_events: Table<StripeEvent>;
      parcels: Table<Parcel>;
      block_groups: Table<BlockGroup>;
      knocks: Table<Knock>;
      pitches: Table<Pitch>;
      hanger_codes: Table<HangerCode>;
      hanger_events: Table<HangerEvent>;
      canvass_plans: Table<CanvassPlan>;
      canvass_summaries: Table<CanvassSummary>;
      canvass_settings: Table<CanvassSettings>;
      website_settings: Table<WebsiteSettings>;
      instant_quotes: Table<InstantQuoteRow>;
      snow_settings: Table<SnowSettings>;
      snow_customers: Table<SnowCustomer>;
      snow_pushes: Table<SnowPush>;
      snow_routes: Table<SnowRoute>;
      snow_bills: Table<SnowBill>;
      mow_settings: Table<MowSettings>;
      mow_customers: Table<MowCustomer>;
      mow_cuts: Table<MowCut>;
      mow_routes: Table<MowRoute>;
      mow_bills: Table<MowBill>;
      agent_drafts: Table<AgentDraft>;
      agent_action_log: Table<AgentActionLog>;
      price_sheet: Table<PriceSheetRow>;
    };
    Views: {
      /** Crew-safe view of jobs: no prices, no customer phone/email. */
      crew_jobs: {
        Row: {
          id: string;
          status: JobStatus;
          start_at: string | null;
          end_at: string | null;
          est_minutes: number;
          crew_size: number;
          weather_hold: boolean;
          customer_name: string;
          address: string | null;
          lat: number | null;
          lng: number | null;
          services: string[];
          notes: string | null;
          actual_minutes: number | null;
          started_at: string | null;
          completed_at: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      claim_task: { Args: { p_role: FleetRole; p_worker: string }; Returns: FleetTask[] };
      complete_task: { Args: { p_id: string; p_result: Record<string, unknown> | null }; Returns: undefined };
      fail_task: { Args: { p_id: string; p_error: string; p_retry_in?: string | null }; Returns: FleetTaskStatus };
      requeue_stale_tasks: { Args: { p_stale?: string }; Returns: number };
      current_role: { Args: Record<string, never>; Returns: Role | null };
      is_owner: { Args: Record<string, never>; Returns: boolean };
      ai_spend_this_month: { Args: Record<string, never>; Returns: number };
      enqueue_task: {
        Args: { p_type: FleetTaskType; p_role: FleetRole; p_payload: FleetTaskPayload; p_run_after?: string; p_dedupe_key?: string };
        Returns: string;
      };
    };
    Enums: {
      role: Role;
      lead_status: LeadStatus;
      quote_status: QuoteStatus;
      quote_item_status: QuoteItemStatus;
      job_status: JobStatus;
      assignment_status: AssignmentStatus;
      exception_kind: ExceptionKind;
      exception_status: ExceptionStatus;
      approval_kind: ApprovalKind;
      approval_status: ApprovalStatus;
      ad_channel: AdChannel;
      ad_status: AdStatus;
      message_channel: MessageChannel;
      message_kind: MessageKind;
      message_status: MessageStatus;
      fleet_role: FleetRole;
      fleet_task_type: FleetTaskType;
      fleet_task_status: FleetTaskStatus;
      knock_outcome: KnockOutcome;
      hanger_event: HangerEventKind;
      home_pattern: HomePattern;
      snow_plan: SnowPlan;
      mow_frequency: MowFrequency;
    };
    CompositeTypes: Record<string, never>;
  };
};

export type Tables = Database["public"]["Tables"];
export type TableName = keyof Tables;
export type Row<T extends TableName> = Tables[T]["Row"];
export type CrewJob = Database["public"]["Views"]["crew_jobs"]["Row"];

export const DEFAULT_AUTOPILOT: AutopilotRules = {
  ad: { enabled: false },
  quote: { enabled: false, max_total: null },
  custom_item: { enabled: false },
  booking: { enabled: false },
  followup: { enabled: false },
  crew_change: { enabled: false },
  drop: { enabled: false },
  weather_hold: { enabled: false },
};
