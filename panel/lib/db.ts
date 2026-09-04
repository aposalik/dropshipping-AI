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
`;

let _bootstrapped = false;

async function bootstrap() {
  if (_bootstrapped) return;
  _bootstrapped = true;
  const stmts = SCHEMA.split(';').map(s => s.trim()).filter(Boolean);
  for (const sql of stmts) {
    await db.execute(sql);
  }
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
    'ad-manager', 'social-media',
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
  'ad-manager', 'social-media',
];

export default db;
