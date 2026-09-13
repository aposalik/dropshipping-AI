import { createClient, type Client, type InArgs } from '@libsql/client';

const db: Client = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:data/panel.db',
  authToken: process.env.TURSO_AUTH_TOKEN,
});

// ─── Schema bootstrap ────────────────────────────────────────────────────────
// Runs once on first import. Turso supports CREATE TABLE IF NOT EXISTS fine.

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name          TEXT NOT NULL DEFAULT '',
    role          TEXT NOT NULL DEFAULT 'customer',
    language      TEXT NOT NULL DEFAULT 'tr',
    theme         TEXT NOT NULL DEFAULT 'dark',
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS user_permissions (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   INTEGER NOT NULL,
    section   TEXT NOT NULL,
    enabled   INTEGER NOT NULL DEFAULT 1,
    UNIQUE(user_id, section),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS shopify_stores (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    shop_domain  TEXT NOT NULL UNIQUE,
    access_token TEXT NOT NULL,
    api_key      TEXT,
    api_secret   TEXT,
    active       INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS shopify_order_sync_state (
    store_id INTEGER PRIMARY KEY,
    historical_access INTEGER NOT NULL DEFAULT 0,
    backfill_started_at TEXT,
    backfill_completed_at TEXT,
    last_successful_sync_at TEXT,
    last_order_updated_at TEXT,
    last_cursor TEXT,
    last_error TEXT,
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS shopify_synced_orders (
    store_id INTEGER NOT NULL,
    shopify_order_id TEXT NOT NULL,
    order_json TEXT NOT NULL,
    order_updated_at TEXT NOT NULL,
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (store_id, shopify_order_id),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS shopify_product_sales_daily (
    store_id INTEGER NOT NULL,
    shopify_product_id TEXT NOT NULL,
    sales_date TEXT NOT NULL,
    currency TEXT NOT NULL,
    gross_revenue INTEGER NOT NULL DEFAULT 0,
    discounts INTEGER NOT NULL DEFAULT 0,
    refunds INTEGER NOT NULL DEFAULT 0,
    net_revenue INTEGER NOT NULL DEFAULT 0,
    units_sold INTEGER NOT NULL DEFAULT 0,
    order_count INTEGER NOT NULL DEFAULT 0,
    synced_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (store_id, shopify_product_id, sales_date, currency),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_shopify_sales_product_date
    ON shopify_product_sales_daily(store_id, shopify_product_id, sales_date);

  CREATE TABLE IF NOT EXISTS niche_product_shopify_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    niche_product_key TEXT NOT NULL,
    niche_product_name TEXT NOT NULL,
    store_id INTEGER NOT NULL,
    shopify_product_id TEXT NOT NULL,
    shopify_product_title TEXT NOT NULL,
    match_confidence REAL NOT NULL DEFAULT 0,
    match_method TEXT NOT NULL DEFAULT 'title',
    status TEXT NOT NULL CHECK(status IN ('suggested', 'confirmed', 'rejected')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(niche_product_key, store_id),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS api_usage (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    provider   TEXT NOT NULL,
    feature    TEXT NOT NULL,
    tokens_in  INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    images     INTEGER NOT NULL DEFAULT 0,
    cost_usd   REAL    NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_api_usage_created ON api_usage(created_at);

  CREATE TABLE IF NOT EXISTS buffer_accounts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    api_key    TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS meta_accounts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL UNIQUE,
    token      TEXT NOT NULL,
    name       TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS meta_insight_snapshots (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id    TEXT NOT NULL,
    object_id     TEXT NOT NULL,
    object_level  TEXT NOT NULL,
    object_name   TEXT NOT NULL,
    parent_id     TEXT,
    date_preset   TEXT NOT NULL,
    snapshot_date TEXT NOT NULL,
    date_start    TEXT,
    date_stop     TEXT,
    metrics_json  TEXT NOT NULL,
    collected_at  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(account_id, object_id, object_level, date_preset, snapshot_date)
  );

  CREATE INDEX IF NOT EXISTS idx_meta_snapshots_object
    ON meta_insight_snapshots(account_id, object_level, object_id, snapshot_date);

  CREATE INDEX IF NOT EXISTS idx_meta_snapshots_collected
    ON meta_insight_snapshots(collected_at);

  CREATE TABLE IF NOT EXISTS shopify_product_economics (
    id                           INTEGER PRIMARY KEY AUTOINCREMENT,
    store_id                     INTEGER NOT NULL,
    product_id                   TEXT NOT NULL,
    variant_id                   TEXT NOT NULL DEFAULT '',
    product_title                TEXT NOT NULL,
    currency                     TEXT NOT NULL DEFAULT 'USD',
    selling_price                REAL,
    supplier_cost                REAL,
    inbound_freight              REAL,
    prep_receiving               REAL,
    pick_pack                    REAL,
    outbound_shipping            REAL,
    payment_fee_percent          REAL,
    payment_fee_fixed            REAL,
    refund_reserve_percent       REAL,
    average_discount_percent     REAL,
    other_variable_cost          REAL,
    target_profit_margin_percent REAL,
    updated_at                   TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(store_id, product_id, variant_id),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id)
  );

  CREATE TABLE IF NOT EXISTS meta_campaign_product_mappings (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id     TEXT NOT NULL,
    campaign_id    TEXT NOT NULL,
    campaign_name  TEXT NOT NULL,
    store_id       INTEGER NOT NULL,
    product_id     TEXT NOT NULL,
    variant_id     TEXT NOT NULL DEFAULT '',
    product_title  TEXT NOT NULL,
    match_method   TEXT NOT NULL DEFAULT 'manual',
    confirmed      INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(account_id, campaign_id),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id)
  );

  CREATE INDEX IF NOT EXISTS idx_meta_campaign_product
    ON meta_campaign_product_mappings(store_id, product_id, variant_id);

  CREATE TABLE IF NOT EXISTS shopify_order_snapshots (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    store_id         INTEGER NOT NULL,
    order_id         TEXT NOT NULL,
    order_name       TEXT NOT NULL,
    created_at       TEXT NOT NULL,
    currency         TEXT NOT NULL,
    financial_status TEXT NOT NULL,
    cancelled_at     TEXT,
    landing_site     TEXT,
    referring_site   TEXT,
    source_name      TEXT,
    gross_revenue    REAL NOT NULL DEFAULT 0,
    discounts        REAL NOT NULL DEFAULT 0,
    refunds          REAL NOT NULL DEFAULT 0,
    net_revenue      REAL NOT NULL DEFAULT 0,
    line_items_json  TEXT NOT NULL DEFAULT '[]',
    synced_at        TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(store_id, order_id),
    FOREIGN KEY (store_id) REFERENCES shopify_stores(id)
  );

  CREATE INDEX IF NOT EXISTS idx_shopify_orders_created
    ON shopify_order_snapshots(store_id, created_at);

  CREATE TABLE IF NOT EXISTS meta_tracking_health_snapshots (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id            TEXT NOT NULL,
    date_preset           TEXT NOT NULL,
    snapshot_date         TEXT NOT NULL,
    period_start          TEXT NOT NULL,
    period_end            TEXT NOT NULL,
    status                TEXT NOT NULL,
    scaling_eligible      INTEGER NOT NULL DEFAULT 0,
    snapshot_json         TEXT NOT NULL,
    checked_at            TEXT NOT NULL,
    source_collected_at   TEXT NOT NULL,
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(account_id, date_preset, snapshot_date)
  );

  CREATE INDEX IF NOT EXISTS idx_tracking_health_current
    ON meta_tracking_health_snapshots(account_id, date_preset, checked_at DESC);

  CREATE INDEX IF NOT EXISTS idx_tracking_health_history
    ON meta_tracking_health_snapshots(account_id, snapshot_date DESC);

  CREATE TABLE IF NOT EXISTS ad_alerts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    type        TEXT NOT NULL,
    level       TEXT NOT NULL DEFAULT 'warning',
    campaign_id TEXT,
    adset_id    TEXT,
    message     TEXT NOT NULL,
    resolved    INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_ad_alerts_resolved ON ad_alerts(resolved);

  CREATE TABLE IF NOT EXISTS buffer_cache (
    cache_key  TEXT PRIMARY KEY,
    payload    TEXT NOT NULL,
    cached_at  INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS niche_candidates (
    id              TEXT PRIMARY KEY,
    canonical_name  TEXT NOT NULL,
    category        TEXT,
    problem_solved  TEXT,
    classification  TEXT NOT NULL DEFAULT 'watch',
    axes_json       TEXT,
    sources_json    TEXT,
    metrics_json    TEXT,
    mega_tag_sat    REAL NOT NULL DEFAULT 0,
    failed_gates    TEXT,
    first_seen      TEXT NOT NULL DEFAULT (datetime('now')),
    last_updated    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS niche_observations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    candidate_id    TEXT,
    source          TEXT NOT NULL,
    source_id       TEXT,
    source_url      TEXT,
    raw_json        TEXT,
    observed_at     TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (candidate_id) REFERENCES niche_candidates(id)
  );

  CREATE INDEX IF NOT EXISTS idx_niche_obs_candidate ON niche_observations(candidate_id);
  CREATE INDEX IF NOT EXISTS idx_niche_obs_source ON niche_observations(source);

  CREATE TABLE IF NOT EXISTS niche_scrape_sessions (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    niche         TEXT NOT NULL,
    sources       TEXT NOT NULL,
    video_count   INTEGER NOT NULL DEFAULT 0,
    cluster_count INTEGER NOT NULL DEFAULT 0,
    data_json     TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_niche_sessions_created ON niche_scrape_sessions(created_at);

  CREATE TABLE IF NOT EXISTS niche_progress_pool (
    id                      INTEGER PRIMARY KEY AUTOINCREMENT,
    product_name            TEXT NOT NULL,
    product_image           TEXT,
    score                   REAL NOT NULL DEFAULT 0,
    signal                  TEXT NOT NULL DEFAULT 'watch',
    why                     TEXT,
    ad_count                INTEGER NOT NULL DEFAULT 0,
    replication_count       INTEGER NOT NULL DEFAULT 0,
    days_running            INTEGER NOT NULL DEFAULT 0,
    store_link              TEXT,
    store_domain            TEXT,
    current_marketplace     TEXT,
    recommended_marketplace TEXT,
    page_name               TEXT,
    page_likes              INTEGER DEFAULT 0,
    ad_copy                 TEXT,
    ad_library_url          TEXT,
    meta_json               TEXT,
    status                  TEXT NOT NULL DEFAULT 'new',
    added_at                TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_niche_pool_status ON niche_progress_pool(status);

  CREATE TABLE IF NOT EXISTS store_builder_templates (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    zip_filename  TEXT NOT NULL,
    manifest_json TEXT,
    spec_version  TEXT,
    dawn_version  TEXT,
    section_count INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'analyzing',
    error         TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS store_builder_builds (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    name                     TEXT NOT NULL,
    shop_id                  INTEGER NOT NULL,
    product_shopify_id       TEXT NOT NULL,
    product_handle           TEXT,
    product_title            TEXT,
    template_id              INTEGER NOT NULL,
    palette_id               TEXT NOT NULL,
    palette_json             TEXT NOT NULL,
    source_theme_shopify_id  TEXT,
    status                   TEXT NOT NULL DEFAULT 'pending',
    fact_sheet_json          TEXT,
    copy_output_json         TEXT,
    generated_templates_json TEXT,
    gate_results_json        TEXT,
    draft_theme_id           TEXT,
    preview_url              TEXT,
    error                    TEXT,
    brand_name               TEXT,
    created_at               TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (shop_id)     REFERENCES shopify_stores(id),
    FOREIGN KEY (template_id) REFERENCES store_builder_templates(id)
  );

  CREATE TABLE IF NOT EXISTS store_builder_build_logs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    build_id     INTEGER NOT NULL,
    step         TEXT NOT NULL,
    level        TEXT NOT NULL DEFAULT 'info',
    message      TEXT NOT NULL,
    payload_json TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (build_id) REFERENCES store_builder_builds(id)
  );

  CREATE INDEX IF NOT EXISTS idx_sb_build_logs ON store_builder_build_logs(build_id, created_at);

  CREATE TABLE IF NOT EXISTS niche_image_hashes (
    image_url  TEXT PRIMARY KEY,
    dhash      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_niche_hashes_dhash ON niche_image_hashes(dhash);

  -- Supplier lookups cached by query, not by verdict: CJ throttles to
  -- ~1 req/sec, so the search response is the expensive part, while the
  -- match decision depends on the individual ad's image hash.
  CREATE TABLE IF NOT EXISTS niche_supplier_queries (
    query      TEXT PRIMARY KEY,
    candidates TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Domain registration dates for the brand exclusion filter.
  -- registered_at NULL means "RDAP answered but carried no registration
  -- event" — a cached negative. A domain that could not be looked up at
  -- all is simply ABSENT, and the filter must read a missing row as
  -- "unknown age, keep the product", never as "old". Registration dates
  -- do not change, so successful rows never expire.
  CREATE TABLE IF NOT EXISTS niche_domain_age (
    domain        TEXT PRIMARY KEY,
    registered_at TEXT,
    checked_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ugc_avatars (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    label       TEXT NOT NULL,
    country     TEXT NOT NULL,
    description TEXT NOT NULL,
    image_url   TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS api_connections (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    provider     TEXT NOT NULL,
    label        TEXT NOT NULL,
    api_key      TEXT NOT NULL,
    top_up_usd   REAL,
    balance      REAL,
    balance_unit TEXT,
    last_checked TEXT,
    added_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- ═══════════════════════════════════════════════════════════════
  -- MARKET GAP SCANNER + NICHE SCRAPER AUTOMATIC
  -- See PLAN-market-gap.md
  -- ═══════════════════════════════════════════════════════════════

  -- Google Trends per-geo demand. Only SUCCESSES are written here:
  -- caching a failed lookup would freeze a transient Trends outage
  -- into 72h of false 'no demand' verdicts.
  CREATE TABLE IF NOT EXISTS niche_trend_cache (
    keyword     TEXT NOT NULL,
    country     TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (keyword, country)
  );

  -- Product noun -> what a local advertiser actually writes. Translations
  -- do not go stale, so this has no TTL; steady-state it makes the
  -- nightly localize step free.
  CREATE TABLE IF NOT EXISTS niche_localized_terms (
    query      TEXT NOT NULL,
    country    TEXT NOT NULL,
    terms_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (query, country)
  );

  -- Nightly pipeline state machine. Vercel Hobby caps functions at 60s
  -- and crons at once per day, so the run cannot live in one invocation:
  -- each tick advances ONE step and persists here, letting the chain
  -- resume after a crash, timeout or cold start. See PLAN §4.2.
  CREATE TABLE IF NOT EXISTS niche_auto_jobs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    run_date     TEXT NOT NULL,
    niche        TEXT NOT NULL,
    -- The market the ads are DISCOVERED in. A job is (niche, source),
    -- because "what sells in the US that nobody sells in DE" and the
    -- same question asked from the UK are different questions with
    -- different answers.
    source_country TEXT NOT NULL DEFAULT 'US',
    step         TEXT NOT NULL DEFAULT 'scrape',
    status       TEXT NOT NULL DEFAULT 'pending',
    cursor       INTEGER NOT NULL DEFAULT 0,
    apify_run_id TEXT,
    dataset_id   TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}',
    error        TEXT,
    attempts     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_auto_jobs_status ON niche_auto_jobs(status, id);
  CREATE INDEX IF NOT EXISTS idx_auto_jobs_date   ON niche_auto_jobs(run_date);

  -- Cross-night dedup. Matched on EITHER normalized title tokens or the
  -- creative dHash, because sellers rename the same physical product
  -- constantly. Expiry is deliberate: a permanent skip list slowly goes
  -- blind as markets change (PLAN §4.4).
  CREATE TABLE IF NOT EXISTS niche_seen_products (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    fingerprint   TEXT NOT NULL,
    image_dhash   TEXT,
    product_name  TEXT,
    outcome       TEXT NOT NULL DEFAULT 'shown',
    first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_seen_fp    ON niche_seen_products(fingerprint);
  CREATE INDEX IF NOT EXISTS idx_seen_dhash ON niche_seen_products(image_dhash);

  -- Compact cross-scraper product visibility. A row contains identity
  -- signals only; full ads/products stay in their owning result tables.
  -- Seen entries expire after 30 days. Product title alone is never a match.
  CREATE TABLE IF NOT EXISTS niche_product_visibility (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id               INTEGER NOT NULL,
    mode                  TEXT NOT NULL DEFAULT 'seen',
    source                TEXT NOT NULL,
    url_hash              TEXT,
    supplier_key          TEXT,
    image_dhash           TEXT,
    title_fingerprint     TEXT NOT NULL,
    semantic_fingerprint  TEXT,
    created_at            TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at            TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_product_visibility_user_expiry
    ON niche_product_visibility(user_id, expires_at);
  CREATE INDEX IF NOT EXISTS idx_product_visibility_url
    ON niche_product_visibility(url_hash);
  CREATE INDEX IF NOT EXISTS idx_product_visibility_supplier
    ON niche_product_visibility(supplier_key);
  CREATE INDEX IF NOT EXISTS idx_product_visibility_image
    ON niche_product_visibility(image_dhash);

  -- The morning review queue.
  CREATE TABLE IF NOT EXISTS niche_auto_results (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    run_date     TEXT NOT NULL,
    niche        TEXT NOT NULL,
    product_json TEXT NOT NULL,
    market_scan  TEXT NOT NULL,
    best_market  TEXT,
    reviewed     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_auto_results_date ON niche_auto_results(run_date, reviewed);

  -- TrendTrack Winning Products runs are intentionally separate from the
  -- existing Ad Library sessions. Each HTTP call advances one persisted step,
  -- keeping paid research resumable inside Vercel Hobby's 60 second ceiling.
  CREATE TABLE IF NOT EXISTS trendtrack_winning_runs (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id          INTEGER NOT NULL,
    niche            TEXT NOT NULL,
    market           TEXT NOT NULL DEFAULT 'US',
    research_month   TEXT NOT NULL,
    research_month_end TEXT,
    research_mode    TEXT NOT NULL DEFAULT 'deep',
    semantic_json    TEXT NOT NULL DEFAULT '{}',
    credit_cap       INTEGER NOT NULL DEFAULT 250,
    stage            TEXT NOT NULL DEFAULT 'expand',
    stage_cursor     INTEGER NOT NULL DEFAULT 0,
    status           TEXT NOT NULL DEFAULT 'pending',
    version          INTEGER NOT NULL DEFAULT 0,
    lease_until      TEXT,
    initial_balance  INTEGER,
    current_balance  INTEGER,
    actual_credits   INTEGER NOT NULL DEFAULT 0,
    keywords_json    TEXT NOT NULL DEFAULT '[]',
    exclusions_json  TEXT NOT NULL DEFAULT '[]',
    winner_key       TEXT,
    cache_hits       INTEGER NOT NULL DEFAULT 0,
    error            TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tt_winning_runs_user_created
    ON trendtrack_winning_runs(user_id, created_at);

  CREATE TABLE IF NOT EXISTS trendtrack_winning_candidates (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id           INTEGER NOT NULL,
    candidate_key    TEXT NOT NULL,
    rank_position    INTEGER NOT NULL DEFAULT 0,
    candidate_json   TEXT NOT NULL,
    evidence_json    TEXT NOT NULL DEFAULT '[]',
    updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(run_id, candidate_key),
    FOREIGN KEY (run_id) REFERENCES trendtrack_winning_runs(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tt_winning_candidates_run_rank
    ON trendtrack_winning_candidates(run_id, rank_position);

  CREATE TABLE IF NOT EXISTS trendtrack_request_cache (
    fingerprint      TEXT PRIMARY KEY,
    endpoint         TEXT NOT NULL,
    response_json    TEXT NOT NULL,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_tt_request_cache_created
    ON trendtrack_request_cache(created_at);

  CREATE TABLE IF NOT EXISTS trendtrack_credit_ledger (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id           INTEGER NOT NULL,
    stage            TEXT NOT NULL,
    stage_cursor     INTEGER NOT NULL DEFAULT 0,
    endpoint         TEXT NOT NULL,
    before_balance   INTEGER,
    after_balance    INTEGER,
    actual_delta     INTEGER NOT NULL DEFAULT 0,
    cache_hit        INTEGER NOT NULL DEFAULT 0,
    success          INTEGER NOT NULL DEFAULT 0,
    request_id       TEXT,
    error            TEXT,
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (run_id) REFERENCES trendtrack_winning_runs(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tt_credit_ledger_run
    ON trendtrack_credit_ledger(run_id, id);

  -- Higgsfield-style template gallery. Each template is a validated
  -- pipeline (workflow_json) plus a silent preview MP4. The recreate
  -- flow executes workflow_json with user-supplied product + avatar +
  -- edit notes; template structure never changes, only placeholders do.
  CREATE TABLE IF NOT EXISTS ugc_templates (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    label                 TEXT NOT NULL,
    category              TEXT NOT NULL,          -- ugc | product_shot | motion | ads | posters
    preview_video_url     TEXT NOT NULL,          -- silent template MP4 (Cloudinary)
    thumbnail_url         TEXT,                   -- Cloudinary auto-derived poster JPG
    description           TEXT NOT NULL DEFAULT '',
    workflow_json         TEXT NOT NULL,          -- pipeline recipe (see docs)
    default_image_model   TEXT,
    default_video_model   TEXT,
    estimated_cost_usd    REAL,
    duration_seconds      REAL,
    active                INTEGER NOT NULL DEFAULT 1,
    created_at            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_ugc_templates_category
    ON ugc_templates(category, active);

  CREATE TABLE IF NOT EXISTS stock_cache (
    cache_key   TEXT PRIMARY KEY,
    payload     TEXT NOT NULL,
    expires_at  TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_stock_cache_expires ON stock_cache(expires_at);

  CREATE TABLE IF NOT EXISTS smart_video_assets (
    public_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_smart_video_assets_user ON smart_video_assets(user_id);

  CREATE TABLE IF NOT EXISTS smart_video_jobs (
    job_id     TEXT PRIMARY KEY,
    status     TEXT NOT NULL DEFAULT 'pending',
    payload    TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_smart_video_jobs_status ON smart_video_jobs(status);

  CREATE TABLE IF NOT EXISTS stock_usage (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id      TEXT NOT NULL,
    scene_id    TEXT NOT NULL,
    provider    TEXT NOT NULL,
    asset_type  TEXT NOT NULL,
    asset_id    TEXT,
    asset_url   TEXT NOT NULL,
    author      TEXT,
    author_url  TEXT,
    license     TEXT NOT NULL DEFAULT 'free',
    source_page TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_stock_usage_job ON stock_usage(job_id);

  CREATE TABLE IF NOT EXISTS heygen_avatars (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    cloudinary_id   TEXT NOT NULL,
    image_url       TEXT NOT NULL,
    name            TEXT NOT NULL DEFAULT '',
    heygen_group_id TEXT,
    heygen_avatar_id TEXT,
    heygen_look_id  TEXT,
    status          TEXT NOT NULL DEFAULT 'pending',
    error           TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_heygen_avatars_cloudinary ON heygen_avatars(cloudinary_id);
`;

/* ─── Additive migrations ────────────────────────────────────────
   SCHEMA above is all CREATE TABLE IF NOT EXISTS, which is idempotent
   and can therefore run on every boot. ALTER TABLE ADD COLUMN is NOT —
   it throws once the column exists — so columns added to a table that
   already shipped go here instead, each guarded by an existence check.

   Adding them to the CREATE TABLE body would be a silent no-op on every
   existing deployment, since IF NOT EXISTS skips the whole statement
   when the table is there.
   ─────────────────────────────────────────────────────────────── */
const COLUMN_MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: 'shopify_stores', column: 'granted_scopes', ddl: "TEXT NOT NULL DEFAULT ''" },
  { table: 'shopify_stores', column: 'currency', ddl: 'TEXT' },
  /* Phase 3: carry the market-gap scan into the pool, so the team sees
     WHY a country was recommended rather than just its code. */
  { table: 'niche_progress_pool', column: 'market_scan_json', ddl: 'TEXT' },
  /* Who on the team picked this up, so two people do not build the same
     store. Nullable — an unclaimed product is the normal state. */
  { table: 'niche_progress_pool', column: 'assigned_to', ddl: 'TEXT' },
  { table: 'niche_progress_pool', column: 'claimed_at', ddl: 'TEXT' },
  /* Which nightly run produced it, for tracing a bad recommendation
     back to the run that made it. */
  { table: 'niche_progress_pool', column: 'source_run_date', ddl: 'TEXT' },
  /* Also present in the CREATE TABLE above. Listed here as well because
     IF NOT EXISTS silently skips the whole statement on any database
     that already created the table without this column. */
  { table: 'niche_auto_jobs', column: 'source_country', ddl: "TEXT NOT NULL DEFAULT 'US'" },
  /* TrendTrack v2 keeps old single-month rows readable while allowing a
     persisted first-seen range and real Standard/Deep execution modes. */
  { table: 'trendtrack_winning_runs', column: 'research_month_end', ddl: 'TEXT' },
  { table: 'trendtrack_winning_runs', column: 'research_mode', ddl: "TEXT NOT NULL DEFAULT 'deep'" },
  { table: 'trendtrack_winning_runs', column: 'semantic_json', ddl: "TEXT NOT NULL DEFAULT '{}'" },
  /* Store the uploaded theme ZIP bytes (base64) in the DB so Store Builder
     works on Vercel's read-only/stateless serverless filesystem instead of
     writing to process.cwd()/user-themes (which EROFS on write and ENOENT on
     read across invocations). ~1MB ZIP → ~1.4MB base64, well within libsql. */
  { table: 'store_builder_templates', column: 'zip_base64', ddl: 'TEXT' },
  /* Multi-account switcher. Each Meta ad account gets a last_used_at bump
     when picked from the switcher; default sort is DESC so the most recent
     account is preselected on the next visit. */
  { table: 'meta_accounts', column: 'last_used_at', ddl: 'TEXT' },
];

async function migrate() {
  for (const m of COLUMN_MIGRATIONS) {
    try {
      const info = await db.execute(`PRAGMA table_info(${m.table})`);
      const has = info.rows.some(r => String(r['name']) === m.column);
      if (!has) {
        await db.execute(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.ddl}`);
      }
    } catch {
      /* Never let a migration take the app down. A missing optional
         column degrades a feature; a throw here would break every
         route, since bootstrap() runs on all of them. */
    }
  }

  // Grant 'preplarge' permission to all existing users who don't have it yet
  try {
    await db.execute(
      `INSERT OR IGNORE INTO user_permissions (user_id, section, enabled)
       SELECT id, 'preplarge', 1 FROM users
       WHERE id NOT IN (SELECT user_id FROM user_permissions WHERE section = 'preplarge')`
    );
  } catch {}
}

/* Splits SCHEMA into executable statements.

   Replaces a bare `SCHEMA.split(';')`, which broke on the first semicolon
   that appeared inside a `--` comment: the chunk boundary landed mid-comment,
   the next chunk opened with bare prose, and the parse error aborted the loop.
   Everything declared below that comment was then silently never created —
   four tables, five indexes — and migrate() never ran at all, which is how
   niche_progress_pool ended up missing its ALTER TABLE columns while the rest
   of the app looked healthy. Strip comments first, then split.

   Quote-aware so a literal containing `--` would survive; none do today, but
   the whole point of this function is that the trap must not be re-armed. */
function splitStatements(schema: string): string[] {
  const code = schema.split('\n').map(line => {
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "'") quoted = !quoted;
      else if (!quoted && line[i] === '-' && line[i + 1] === '-') return line.slice(0, i);
    }
    return line;
  }).join('\n');
  return code.split(';').map(s => s.trim()).filter(Boolean);
}

/* Memoised on the PROMISE, not on a boolean set before the work. The old flag
   latched true on entry, so a throw anywhere in here left every later call
   skipping bootstrap entirely and the database half-built for the life of the
   process. Clearing the memo on failure lets the next request retry. */
let _bootstrap: Promise<void> | null = null;

async function bootstrap() {
  if (!_bootstrap) {
    _bootstrap = (async () => {
      for (const sql of splitStatements(SCHEMA)) {
        try {
          await db.execute(sql);
        } catch (e) {
          /* One malformed statement must not cost us the remaining tables or
             the migrations — but it must be VISIBLE, not swallowed. */
          console.error('[db] schema statement failed:', (e as Error).message,
            '\n  at:', sql.split('\n')[0].trim());
        }
      }
      await migrate();
    })().catch((e: unknown) => { _bootstrap = null; throw e; });
  }
  return _bootstrap;
}

// ─── Async helpers ───────────────────────────────────────────────────────────
// These replace the copy-pasted getSettings/getSetting in 44+ route files.

export async function getSettings(): Promise<Record<string, string>> {
  await bootstrap();
  const result = await db.execute('SELECT key, value FROM settings');
  const s: Record<string, string> = {};
  for (const row of result.rows) {
    s[row['key'] as string] = row['value'] as string;
  }
  return s;
}

export async function getSetting(key: string): Promise<string | null> {
  await bootstrap();
  const result = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] });
  return (result.rows[0]?.['value'] as string) ?? null;
}

export async function execute(sql: string, args: InArgs = []) {
  await bootstrap();
  return db.execute({ sql, args });
}

export async function executeBatch(stmts: Array<{ sql: string; args?: InArgs }>) {
  await bootstrap();
  return db.batch(stmts.map(s => ({ sql: s.sql, args: s.args ?? [] })));
}

// Seed default admin if users table is empty
export async function seedAdmin() {
  await bootstrap();
  const result = await db.execute('SELECT COUNT(*) as cnt FROM users');
  const cnt = Number(result.rows[0]?.['cnt'] ?? 0);
  if (cnt > 0) return;

  const { hashSync } = await import('bcryptjs');
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@sellora.com';
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = hashSync(adminPass, 10);

  const ins = await db.execute({
    sql: 'INSERT INTO users (email, password_hash, name, role, language, theme) VALUES (?, ?, ?, ?, ?, ?)',
    args: [adminEmail, hash, 'Admin', 'admin', 'en', 'dark'],
  });

  const adminId = Number(ins.lastInsertRowid);
  const ALL_SECTIONS = [
    'dashboard', 'shopify-products', 'products', 'niche-scraper',
    'store-builder', 'create-ad-videos',
    'ad-manager', 'social-media', 'preplarge',
  ];
  for (const section of ALL_SECTIONS) {
    await db.execute({
      sql: 'INSERT INTO user_permissions (user_id, section, enabled) VALUES (?, ?, 1)',
      args: [adminId, section],
    });
  }
}

export const ALL_SECTIONS = [
  'dashboard', 'shopify-products', 'products', 'niche-scraper',
  'store-builder', 'create-ad-videos',
  'ad-manager', 'social-media', 'preplarge',
];

export default db;
