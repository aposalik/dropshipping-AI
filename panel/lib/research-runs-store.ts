/* Research runs — the durable state for the V2 niche-scraper pipeline.

   Additive to the existing panel. Old `niche_scraper_pool`, `niche_scraper_sessions`
   and `meta_snapshots` are untouched; V2 writes fresh rows into new tables and
   the old page keeps working until the UI is swapped over.

   Bootstrap follows the same pattern as lib/db.ts: lazy CREATE TABLE IF NOT EXISTS
   on first use, memoised on the promise so a mid-bootstrap throw doesn't leave the
   process half-built.

   The spec's data model is superset of what V1 needs. Only tables listed under
   V1 IN-SCOPE below are populated by the initial pipeline (Problem Radar,
   Search Pack, Adaptive Probes). Advertiser/operator/momentum tables are declared
   so the migration lands once, but stay empty until Phases 4+.
*/

import { execute, executeBatch } from '@/lib/db';

/* ─── State machine ──────────────────────────────────────────────
   Every entry represents one durable stage of a research run. A stage
   is either PENDING (not yet reached), RUNNING (in flight), DONE, or
   FAILED. Failed stages are re-runnable — see resumeStage(). */

export const RUN_STATES = [
  'CREATED',
  'PROBLEM_RESEARCH',
  'SEARCH_PACK',
  'META_PROBE',
  'NORMALIZATION',
  'CLUSTERING',
  'BRAND_FILTER',
  'OPERATOR_RESOLUTION',
  'SEARCH_EXPANSION',
  'MOMENTUM_ANALYSIS',
  'MULTISTORE_VALIDATION',
  'SATURATION_ANALYSIS',
  'RISK_ANALYSIS',
  'SUPPLIER_ANALYSIS',
  'ECONOMICS_ANALYSIS',
  'CREATIVE_ANALYSIS',
  'ANGLE_MINING',
  'SCORING',
  'MOMENTUM_SNAPSHOT',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const;
export type RunState = typeof RUN_STATES[number];

/* Which states each stage transitions through. Stages that V1 skips
   are still enumerated so a future phase can slot into an existing
   research_runs row without a schema migration. */
/* Slimmed pipeline — dropped OPERATOR_RESOLUTION, ECONOMICS_ANALYSIS,
   CREATIVE_ANALYSIS, ANGLE_MINING per operator feedback: the full 14-stage
   flow was slow, expensive, and produced too many REJECTs from gates
   with insufficient data (null gates → neutral → mostly rejected anyway).
   Kept the four stages that DO produce actionable signal without a
   supplier or an LLM classifier: brand filter, supplier lookup (soft),
   landing observe + risk (hard-stops only), simplified scoring. */
/* Order matters: RISK_ANALYSIS does landing observation (populating
   product_landing_observations.observed_sell_price). SUPPLIER_ANALYSIS
   reads that price for the sanity check (drop matches where COGS is
   <10% or >50% of observed sell). So Risk MUST run before Supplier.
   ECONOMICS then uses both. */
export const V1_STAGES: RunState[] = [
  'PROBLEM_RESEARCH',
  'SEARCH_PACK',
  'META_PROBE',
  'NORMALIZATION',
  'CLUSTERING',
  'BRAND_FILTER',
  'RISK_ANALYSIS',
  'SUPPLIER_ANALYSIS',
  'ECONOMICS_ANALYSIS',
  'SCORING',
  'MOMENTUM_SNAPSHOT',
];

export type StageStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

/* Provenance tag — one of four values per Part 25 of the spec.
   OBSERVED: read directly from a source (Meta ad start date).
   DERIVED: computed from an OBSERVED value in code (days_running).
   ASSUMED: default heuristic (returns reserve = 8%).
   AI_INFERRED: a language model call produced it. */
export type Provenance = 'OBSERVED' | 'DERIVED' | 'ASSUMED' | 'AI_INFERRED';

/* ─── Schema ───────────────────────────────────────────────────── */

const SCHEMA_STATEMENTS: string[] = [
  /* research_runs — one row per user-initiated pipeline invocation.
     `depth` maps 1/2/3 to Fast/Normal/Deep and controls probe sizes,
     query counts, expansion depth. Budget is USD, spent is USD. */
  `CREATE TABLE IF NOT EXISTS research_runs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    country       TEXT NOT NULL,
    niches_json   TEXT NOT NULL DEFAULT '[]',
    depth         INTEGER NOT NULL DEFAULT 2,
    budget_usd    REAL NOT NULL DEFAULT 1.0,
    spent_usd     REAL NOT NULL DEFAULT 0.0,
    reserved_usd  REAL NOT NULL DEFAULT 0.0,
    state         TEXT NOT NULL DEFAULT 'CREATED',
    current_stage TEXT,
    error         TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at  TEXT
  )`,

  `CREATE INDEX IF NOT EXISTS idx_research_runs_user ON research_runs(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_research_runs_state ON research_runs(state)`,

  /* research_run_stages — one row per (run, stage) tuple. progress_json
     is stage-defined; problem-radar stores {problemsFound, problemsAccepted},
     search-pack stores {queriesGenerated}, meta-probe stores per-query
     yield stats. cost_usd is what the stage actually spent. */
  `CREATE TABLE IF NOT EXISTS research_run_stages (
    run_id       INTEGER NOT NULL,
    stage        TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending',
    started_at   TEXT,
    completed_at TEXT,
    progress_json TEXT NOT NULL DEFAULT '{}',
    cost_usd     REAL NOT NULL DEFAULT 0.0,
    error        TEXT,
    attempts     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (run_id, stage),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,

  /* research_costs — every paid action leaves a trace. This is the
     ground truth the dashboard reads, not the stage cost_usd rollup. */
  `CREATE TABLE IF NOT EXISTS research_costs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id     INTEGER NOT NULL,
    stage      TEXT NOT NULL,
    provider   TEXT NOT NULL,
    action     TEXT NOT NULL,
    units      REAL NOT NULL DEFAULT 0,
    unit_cost  REAL NOT NULL DEFAULT 0,
    cost_usd   REAL NOT NULL DEFAULT 0,
    at         TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_research_costs_run ON research_costs(run_id, at)`,

  /* problem_opportunities — the entry gate to the whole pipeline.
     A row that has no problem_evidence rows must never leave PROBLEM_RESEARCH. */
  `CREATE TABLE IF NOT EXISTS problem_opportunities (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id        INTEGER NOT NULL,
    niche         TEXT NOT NULL,
    country       TEXT NOT NULL,
    name          TEXT NOT NULL,
    summary       TEXT,
    pain_level    INTEGER NOT NULL DEFAULT 0,
    commercial_potential INTEGER NOT NULL DEFAULT 0,
    physical_product_solvable INTEGER NOT NULL DEFAULT 1,
    trend_direction TEXT,
    confidence    REAL NOT NULL DEFAULT 0,
    provenance    TEXT NOT NULL DEFAULT 'AI_INFERRED',
    accepted      INTEGER NOT NULL DEFAULT 0,
    reject_reason TEXT,
    observed_at   TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_problem_opps_run ON problem_opportunities(run_id, accepted)`,

  /* problem_evidence — the receipts. A problem without evidence is
     unranked. Sources are the mentor skill's discovery ladder: reddit,
     amazon-review, tiktok-comment, google-trends, meta-ad-comment. */
  `CREATE TABLE IF NOT EXISTS problem_evidence (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    problem_id  INTEGER NOT NULL,
    source      TEXT NOT NULL,
    url         TEXT,
    quote       TEXT,
    signal_json TEXT,
    observed_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (problem_id) REFERENCES problem_opportunities(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_problem_evidence_problem ON problem_evidence(problem_id)`,

  /* search_packs and search_queries — 1:many per problem, generated
     by the LLM in Phase 2. type is one of problem|symptom|solution|benefit|emotion.
     language is BCP-47 (en, tr, de, fr). */
  `CREATE TABLE IF NOT EXISTS search_packs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    problem_id INTEGER NOT NULL,
    generated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (problem_id) REFERENCES problem_opportunities(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS search_queries (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    pack_id  INTEGER NOT NULL,
    query    TEXT NOT NULL,
    type     TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 5,
    language TEXT NOT NULL DEFAULT 'en',
    FOREIGN KEY (pack_id) REFERENCES search_packs(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_search_queries_pack ON search_queries(pack_id, priority DESC)`,

  /* search_query_runs — one row per (query, run) that we actually
     probed. Adaptive probes read decision back from here to avoid
     re-buying a killed query on a retry. */
  `CREATE TABLE IF NOT EXISTS search_query_runs (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id                INTEGER NOT NULL,
    query_id              INTEGER NOT NULL,
    stage                 TEXT NOT NULL DEFAULT 'probe',
    ads_returned          INTEGER NOT NULL DEFAULT 0,
    relevant              INTEGER NOT NULL DEFAULT 0,
    unique_advertisers    INTEGER NOT NULL DEFAULT 0,
    unique_domains        INTEGER NOT NULL DEFAULT 0,
    clusters              INTEGER NOT NULL DEFAULT 0,
    brand_dominance       REAL NOT NULL DEFAULT 0,
    relevance_ratio       REAL NOT NULL DEFAULT 0,
    cost_usd              REAL NOT NULL DEFAULT 0,
    decision              TEXT NOT NULL DEFAULT 'pending',
    apify_dataset_id      TEXT,
    started_at            TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at          TEXT,
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (query_id) REFERENCES search_queries(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_sqr_run ON search_query_runs(run_id, stage)`,
  `CREATE INDEX IF NOT EXISTS idx_sqr_query ON search_query_runs(query_id)`,

  /* raw_ads — verbatim scraper payload. Kept 30 days so a failed
     downstream stage can be rerun without re-scraping. */
  `CREATE TABLE IF NOT EXISTS raw_ads (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    external_ad_id TEXT,
    page_id        TEXT,
    run_id         INTEGER NOT NULL,
    query_id       INTEGER,
    payload_json   TEXT NOT NULL,
    scraped_at     TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_raw_ads_run ON raw_ads(run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_raw_ads_dedupe ON raw_ads(external_ad_id, run_id)`,

  /* normalized_ads — the shape the rest of the pipeline reads.
     canonical_product_id and operator_id are filled by later stages;
     nullable so a normalization-stage failure doesn't cascade. */
  `CREATE TABLE IF NOT EXISTS normalized_ads (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_ad_id            INTEGER NOT NULL,
    run_id               INTEGER NOT NULL,
    query_id             INTEGER,
    external_ad_id       TEXT,
    page_id              TEXT,
    page_name            TEXT,
    country              TEXT,
    start_date           TEXT,
    end_date             TEXT,
    active               INTEGER NOT NULL DEFAULT 1,
    days_running         INTEGER NOT NULL DEFAULT 0,
    ad_text              TEXT,
    headline             TEXT,
    description          TEXT,
    cta                  TEXT,
    landing_url          TEXT,
    landing_domain       TEXT,
    creative_type        TEXT,
    creative_url         TEXT,
    image_hash           TEXT,
    canonical_product_id INTEGER,
    operator_id          INTEGER,
    scraped_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (raw_ad_id) REFERENCES raw_ads(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_norm_ads_run ON normalized_ads(run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_norm_ads_canonical ON normalized_ads(canonical_product_id)`,
  `CREATE INDEX IF NOT EXISTS idx_norm_ads_page ON normalized_ads(page_id)`,

  /* canonical_products — a physical product across sellers.
     image_hash_centroid is the dHash of the representative creative,
     used for downstream cross-run cluster matching. */
  `CREATE TABLE IF NOT EXISTS canonical_products (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id               INTEGER NOT NULL,
    generic_name         TEXT NOT NULL,
    category             TEXT,
    problem_ids_json     TEXT NOT NULL DEFAULT '[]',
    image_hash_centroid  TEXT,
    representative_image TEXT,
    confidence           REAL NOT NULL DEFAULT 0,
    ad_count             INTEGER NOT NULL DEFAULT 0,
    distinct_domains     INTEGER NOT NULL DEFAULT 0,
    distinct_pages       INTEGER NOT NULL DEFAULT 0,
    median_ad_age        INTEGER,
    created_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_canon_run ON canonical_products(run_id)`,

  /* opportunity_scores — one row per (canonical_product, run).
     gates_json = {g1..g7 in 1-5}, hard_stops_json = list of triggered
     rejection reasons. verdict is the mentor rubric's four-value output.
     evidence_json is the pointer bundle the UI expands per gate. */
  `CREATE TABLE IF NOT EXISTS opportunity_scores (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id                INTEGER NOT NULL,
    canonical_product_id  INTEGER NOT NULL,
    g1_problem            INTEGER,
    g2_velocity           INTEGER,
    g3_wow                INTEGER,
    g4_economics          INTEGER,
    g5_angles             INTEGER,
    g6_supplier           INTEGER,
    g7_compliance         INTEGER,
    saturation_penalty    INTEGER NOT NULL DEFAULT 0,
    raw_score             REAL NOT NULL DEFAULT 0,
    final_score           REAL NOT NULL DEFAULT 0,
    verdict               TEXT NOT NULL DEFAULT 'PENDING',
    hard_stops_json       TEXT NOT NULL DEFAULT '[]',
    top_reasons_json      TEXT NOT NULL DEFAULT '[]',
    evidence_json         TEXT NOT NULL DEFAULT '{}',
    next_action           TEXT,
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE,
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,

  `CREATE INDEX IF NOT EXISTS idx_opp_scores_run ON opportunity_scores(run_id, final_score DESC)`,

  /* Placeholder tables — declared in Phase 1 so later phases don't
     require a second migration. Empty until their stage lands. */
  `CREATE TABLE IF NOT EXISTS advertisers (
    page_id            TEXT PRIMARY KEY,
    page_name          TEXT,
    page_likes         INTEGER,
    first_seen         TEXT,
    brand_risk         INTEGER,
    brand_signals_json TEXT,
    updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
  )`,

  /* Phase 4 — one row per (advertiser, run). brand-filter.ts writes this
     with brand_risk 0-100 and the signal trail; scoring.ts LEFT JOINs
     it to compute the max brand risk across a canonical's advertisers.
     Composite UNIQUE key so ON CONFLICT UPSERT works on both. */
  `CREATE TABLE IF NOT EXISTS brand_assessments (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    advertiser_page_id TEXT NOT NULL,
    run_id             INTEGER NOT NULL,
    brand_risk         INTEGER NOT NULL DEFAULT 0,
    evidence_json      TEXT NOT NULL DEFAULT '{}',
    assessed_at        TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES research_runs(id) ON DELETE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_assess_uniq
     ON brand_assessments(advertiser_page_id, run_id)`,
  `CREATE INDEX IF NOT EXISTS idx_brand_assess_run
     ON brand_assessments(run_id)`,

  `CREATE TABLE IF NOT EXISTS operators (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_email TEXT,
    legal_name     TEXT,
    phone          TEXT,
    evidence_json  TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
  )`,

  `CREATE TABLE IF NOT EXISTS operator_storefront_links (
    operator_id INTEGER NOT NULL,
    domain      TEXT NOT NULL,
    signal      TEXT NOT NULL,
    confidence  REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (operator_id, domain, signal),
    FOREIGN KEY (operator_id) REFERENCES operators(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS supplier_matches_v2 (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_product_id  INTEGER NOT NULL,
    supplier              TEXT,
    pid                   TEXT,
    cogs                  REAL,
    method                TEXT,
    confidence            REAL,
    url                   TEXT,
    image                 TEXT,
    matched_at            TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS economic_assessments (
    canonical_product_id  INTEGER PRIMARY KEY,
    sell_price            REAL,
    landed_cost           REAL,
    markup                REAL,
    contribution          REAL,
    max_cac               REAL,
    gates_json            TEXT,
    assessed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS risk_assessments (
    canonical_product_id  INTEGER PRIMARY KEY,
    flags_json            TEXT,
    hard_stops_json       TEXT,
    score                 INTEGER,
    assessed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,

  /* Phase 8 — snapshots are keyed by fingerprint_id (durable across
     runs), not canonical_product_id (regenerated every run). One row
     per (fingerprint, timestamp). canonical_product_id is kept as a
     back-pointer to the source run so a snapshot always traces to the
     run that produced it. */
  `CREATE TABLE IF NOT EXISTS product_snapshots (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    canonical_product_id  INTEGER,
    fingerprint_id        INTEGER,
    run_id                INTEGER,
    at                    TEXT NOT NULL DEFAULT (datetime('now')),
    active_ads            INTEGER,
    independent_operators INTEGER,
    median_ad_age         INTEGER,
    unique_creatives      INTEGER,
    oldest_ad_days        INTEGER,
    newest_ad_days        INTEGER,
    snapshot_source       TEXT NOT NULL DEFAULT 'run',
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_snap_fingerprint ON product_snapshots(fingerprint_id, at)`,
  `CREATE INDEX IF NOT EXISTS idx_snap_canon ON product_snapshots(canonical_product_id, at)`,

  /* Phase 8 — cross-run product identity. A fingerprint is the durable
     "this is the same physical product" record; canonicals born in each
     run get linked to their fingerprint so snapshots can accumulate
     history over days.

     Match = image hash Hamming <= SAME_CREATIVE_DISTANCE AND shared
     distinctive tokens on generic_name. Stored image_hash_centroid is
     the FIRST run's centroid — never overwritten, so drift is bounded.

     name_tokens_json is a JSON-serialised sorted list of the stemmed
     distinctive tokens for quick candidate lookup. */
  `CREATE TABLE IF NOT EXISTS canonical_fingerprints (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    image_hash_centroid   TEXT,
    name_tokens_json      TEXT NOT NULL DEFAULT '[]',
    generic_name          TEXT NOT NULL,
    representative_image  TEXT,
    first_seen            TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen             TEXT NOT NULL DEFAULT (datetime('now')),
    times_seen            INTEGER NOT NULL DEFAULT 1,
    watched               INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_fingerprint_hash ON canonical_fingerprints(image_hash_centroid)`,
  `CREATE INDEX IF NOT EXISTS idx_fingerprint_watched ON canonical_fingerprints(watched)`,

  /* Phase 7 — one row per representative creative that Haiku vision
     graded. product_visible_ms and hook_visible_ms are heuristic
     estimates from analyzing the thumbnail / poster frame — we don't
     have per-frame video timing without a decoder pass. Boolean fields
     are stored as INTEGER (0/1) to keep libsql happy. */
  `CREATE TABLE IF NOT EXISTS creative_assessments (
    normalized_ad_id      INTEGER PRIMARY KEY,
    canonical_product_id  INTEGER NOT NULL,
    run_id                INTEGER NOT NULL,
    hook_score            INTEGER,
    mechanism_clear       INTEGER NOT NULL DEFAULT 0,
    muted_ok              INTEGER NOT NULL DEFAULT 0,
    problem_visible       INTEGER NOT NULL DEFAULT 0,
    product_visible       INTEGER NOT NULL DEFAULT 0,
    is_supplier_reuse     INTEGER NOT NULL DEFAULT 0,
    creative_type         TEXT,
    evidence_json         TEXT,
    assessed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_creative_canon ON creative_assessments(canonical_product_id)`,

  /* Phase 5 — one observation per canonical product, sourced from the
     representative landing page. Price provenance carries whether the
     sell_price came from JSON-LD (best), og-meta, a regex match, or
     nothing (fallback to heuristic in economics stage). */
  /* G5 — one row per canonical, produced by ANGLE_MINING. angles_json
     is a list of { avatar, moment, tension, evidenceAdIds } triples;
     distinct_angles is len(unique triples). */
  `CREATE TABLE IF NOT EXISTS angle_assessments (
    canonical_product_id  INTEGER PRIMARY KEY,
    distinct_angles       INTEGER NOT NULL DEFAULT 0,
    angles_json           TEXT NOT NULL DEFAULT '[]',
    dominant_angle        TEXT,
    assessed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,

  `CREATE TABLE IF NOT EXISTS product_landing_observations (
    canonical_product_id  INTEGER PRIMARY KEY,
    landing_url           TEXT,
    observed_sell_price   REAL,
    price_currency        TEXT,
    price_provenance      TEXT NOT NULL DEFAULT 'none',
    title                 TEXT,
    description           TEXT,
    weight_grams          REAL,
    dimensions_json       TEXT,
    signals_json          TEXT NOT NULL DEFAULT '{}',
    page_status           INTEGER,
    observed_at           TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (canonical_product_id) REFERENCES canonical_products(id) ON DELETE CASCADE
  )`,
];

/* Additive ALTERs — SQLite has no IF NOT EXISTS for ADD COLUMN, so we
   attempt and swallow the "duplicate column name" error. Only used for
   columns introduced AFTER the initial CREATE TABLE lived on someone's
   Turso instance. */
const ALTER_STATEMENTS: string[] = [
  /* Phase 8 — link every canonical to its cross-run fingerprint. */
  `ALTER TABLE canonical_products ADD COLUMN fingerprint_id INTEGER`,
  /* Shortlist gate — clustering ranks canonicals cheaply, only top-K
     get expensive AI treatment downstream. NULL = not shortlisted. */
  `ALTER TABLE canonical_products ADD COLUMN shortlist_rank INTEGER`,
  /* Phase 8 — product_snapshots was created in Phase 1 with only 4
     analytical columns. Phase 8's CREATE TABLE re-declaration wouldn't
     fire (table already existed), so the new columns need ALTERs. */
  `ALTER TABLE product_snapshots ADD COLUMN fingerprint_id INTEGER`,
  `ALTER TABLE product_snapshots ADD COLUMN run_id INTEGER`,
  `ALTER TABLE product_snapshots ADD COLUMN oldest_ad_days INTEGER`,
  `ALTER TABLE product_snapshots ADD COLUMN newest_ad_days INTEGER`,
  `ALTER TABLE product_snapshots ADD COLUMN snapshot_source TEXT NOT NULL DEFAULT 'run'`,
  /* Meta-probe resumption — a deferred probe used to re-start a fresh
     Apify job on the next tick, double-billing us. With the job_id
     persisted, the next tick can poll+read the ORIGINAL run instead. */
  `ALTER TABLE search_query_runs ADD COLUMN apify_job_id TEXT`,
];

let _bootstrap: Promise<void> | null = null;

/* Same failure-clearing pattern as lib/db.ts bootstrap so a transient
   Turso error on the first import doesn't wedge the process forever. */
export async function ensureResearchSchema(): Promise<void> {
  if (!_bootstrap) {
    _bootstrap = (async () => {
      for (const sql of SCHEMA_STATEMENTS) {
        try {
          await execute(sql);
        } catch (e) {
          console.error('[research-runs] schema failed:', (e as Error).message,
            '\n  at:', sql.split('\n')[0].trim());
        }
      }
      /* Additive alters — safe to fail on second boot when the column
         already exists. Any OTHER failure is real and gets logged. */
      for (const sql of ALTER_STATEMENTS) {
        try {
          await execute(sql);
        } catch (e) {
          const msg = (e as Error).message || '';
          if (!/duplicate column|already exists/i.test(msg)) {
            console.error('[research-runs] alter failed:', msg, '\n  at:', sql);
          }
        }
      }
    })().catch((e: unknown) => { _bootstrap = null; throw e; });
  }
  return _bootstrap;
}

/* ─── Types ────────────────────────────────────────────────────── */

export interface ResearchRunRow {
  id: number;
  user_id: number;
  country: string;
  niches: string[];
  depth: 1 | 2 | 3;
  budget_usd: number;
  spent_usd: number;
  reserved_usd: number;
  state: RunState;
  current_stage: RunState | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface StageRow {
  run_id: number;
  stage: RunState;
  status: StageStatus;
  started_at: string | null;
  completed_at: string | null;
  progress: Record<string, unknown>;
  cost_usd: number;
  error: string | null;
  attempts: number;
}

/* ─── CRUD ─────────────────────────────────────────────────────── */

export interface CreateRunInput {
  userId: number;
  country: string;
  niches: string[];
  depth: 1 | 2 | 3;
  budgetUsd: number;
}

export async function createRun(input: CreateRunInput): Promise<ResearchRunRow> {
  await ensureResearchSchema();
  const res = await execute(
    `INSERT INTO research_runs (user_id, country, niches_json, depth, budget_usd, state, current_stage)
     VALUES (?, ?, ?, ?, ?, 'CREATED', 'PROBLEM_RESEARCH')`,
    [input.userId, input.country, JSON.stringify(input.niches), input.depth, input.budgetUsd],
  );
  const id = Number(res.lastInsertRowid);

  /* Seed every V1 stage as pending so the state machine has rows to update
     rather than insert-or-update on every tick. */
  await executeBatch(
    V1_STAGES.map(stage => ({
      sql: `INSERT INTO research_run_stages (run_id, stage, status) VALUES (?, ?, 'pending')`,
      args: [id, stage],
    })),
  );
  return (await getRun(id))!;
}

export async function getRun(id: number): Promise<ResearchRunRow | null> {
  await ensureResearchSchema();
  const res = await execute(`SELECT * FROM research_runs WHERE id = ?`, [id]);
  const row = res.rows[0];
  if (!row) return null;
  return rowToRun(row);
}

export async function updateRunState(
  id: number, patch: Partial<Pick<ResearchRunRow, 'state' | 'current_stage' | 'error' | 'completed_at'>>,
): Promise<void> {
  await ensureResearchSchema();
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  if (patch.state !== undefined)         { sets.push('state = ?');         args.push(patch.state); }
  if (patch.current_stage !== undefined) { sets.push('current_stage = ?'); args.push(patch.current_stage); }
  if (patch.error !== undefined)         { sets.push('error = ?');         args.push(patch.error); }
  if (patch.completed_at !== undefined)  { sets.push('completed_at = ?');  args.push(patch.completed_at); }
  sets.push(`updated_at = datetime('now')`);
  args.push(id);
  await execute(`UPDATE research_runs SET ${sets.join(', ')} WHERE id = ?`, args);
}

export async function listStages(runId: number): Promise<StageRow[]> {
  await ensureResearchSchema();
  const res = await execute(
    `SELECT run_id, stage, status, started_at, completed_at, progress_json, cost_usd, error, attempts
       FROM research_run_stages WHERE run_id = ?`,
    [runId],
  );
  return res.rows.map(r => ({
    run_id: Number(r['run_id']),
    stage: r['stage'] as RunState,
    status: r['status'] as StageStatus,
    started_at: (r['started_at'] as string) ?? null,
    completed_at: (r['completed_at'] as string) ?? null,
    progress: safeParse(r['progress_json'] as string, {}),
    cost_usd: Number(r['cost_usd'] ?? 0),
    error: (r['error'] as string) ?? null,
    attempts: Number(r['attempts'] ?? 0),
  }));
}

export async function startStage(runId: number, stage: RunState): Promise<void> {
  await ensureResearchSchema();
  await execute(
    `UPDATE research_run_stages
        SET status = 'running',
            started_at = COALESCE(started_at, datetime('now')),
            attempts = attempts + 1,
            error = NULL
      WHERE run_id = ? AND stage = ?`,
    [runId, stage],
  );
  await updateRunState(runId, { state: stage, current_stage: stage });
}

export async function completeStage(
  runId: number, stage: RunState, progress: Record<string, unknown>, costUsd: number,
): Promise<void> {
  await ensureResearchSchema();
  await execute(
    `UPDATE research_run_stages
        SET status = 'done',
            completed_at = datetime('now'),
            progress_json = ?,
            cost_usd = cost_usd + ?
      WHERE run_id = ? AND stage = ?`,
    [JSON.stringify(progress), costUsd, runId, stage],
  );
}

export async function failStage(runId: number, stage: RunState, error: string): Promise<void> {
  await ensureResearchSchema();
  await execute(
    `UPDATE research_run_stages
        SET status = 'failed', completed_at = datetime('now'), error = ?
      WHERE run_id = ? AND stage = ?`,
    [error, runId, stage],
  );
}

/* nextStage returns the next `pending` stage in the V1 order.
   Called by the state-machine dispatcher to decide what to run next. */
export async function nextStage(runId: number): Promise<RunState | null> {
  const stages = await listStages(runId);
  const byStage = new Map(stages.map(s => [s.stage, s]));
  for (const stage of V1_STAGES) {
    const row = byStage.get(stage);
    if (!row || row.status === 'pending' || row.status === 'failed') return stage;
    if (row.status === 'running') return stage;
  }
  return null;
}

/* ─── Utils ────────────────────────────────────────────────────── */

function rowToRun(r: Record<string, unknown>): ResearchRunRow {
  return {
    id: Number(r['id']),
    user_id: Number(r['user_id']),
    country: r['country'] as string,
    niches: safeParse(r['niches_json'] as string, []),
    depth: (Number(r['depth']) as 1 | 2 | 3) || 2,
    budget_usd: Number(r['budget_usd'] ?? 0),
    spent_usd: Number(r['spent_usd'] ?? 0),
    reserved_usd: Number(r['reserved_usd'] ?? 0),
    state: r['state'] as RunState,
    current_stage: (r['current_stage'] as RunState) ?? null,
    error: (r['error'] as string) ?? null,
    created_at: r['created_at'] as string,
    updated_at: r['updated_at'] as string,
    completed_at: (r['completed_at'] as string) ?? null,
  };
}

function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}
