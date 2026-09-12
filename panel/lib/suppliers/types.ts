/* ═══════════════════════════════════════════════════════════════
   SUPPLIER ABSTRACTION

   Three catalogues with nothing in common at the wire level:

     • CJ        — token auth, ~1 req/1.1s hard throttle, returns
                   `productNameEn` / `sellPrice` / `productImage`.
     • AliExpress— TOP/IOP signed request (app key + secret + HMAC),
                   optional, usually NOT configured.
     • Zendrop   — bearer token, flat `/catalog?query=` search.

   The matcher only ever needs four things from a listing: a title to
   score against, a price for COGS, an image to perceptually hash, and
   an id/url to show the user. So every adapter collapses to
   `SupplierHit` and the ranking logic in supplier-match.ts stays
   supplier-agnostic — adding a fourth catalogue is one adapter, not a
   second copy of the ranker.
   ═══════════════════════════════════════════════════════════════ */

export type SupplierName = 'cj' | 'aliexpress' | 'zendrop';

/* Waterfall order. CJ first because it is free, automated and already
   proven against this pipeline; AliExpress second for breadth on new /
   viral items CJ has not listed yet; Zendrop last because it is the
   fulfilment choice for proven winners rather than a discovery index.
   Matches the vendor guidance in SKILLS-nich-product.md. */
export const SUPPLIER_ORDER: SupplierName[] = ['cj', 'aliexpress', 'zendrop'];

export interface SupplierHit {
  supplier: SupplierName;
  /* Supplier-native product id. Unique only within a supplier, so the
     matcher keys distance maps on `${supplier}:${pid}`. */
  pid: string;
  title: string;
  /* USD. null when the catalogue returned an unparseable price — the
     matcher treats that as "unknown", never as free. */
  cogs: number | null;
  image: string | null;
  url: string;
}

export interface SupplierAdapter {
  name: SupplierName;
  /* Cheap, no network. False here means "skip silently" — never an
     error, never a log line. Unconfigured AliExpress is the expected
     state, not a fault. */
  isConfigured(): Promise<boolean>;
  /* Must never throw and never reject: a supplier outage degrades the
     waterfall to the next tier, it does not fail the scan. Return []. */
  search(query: string, limit: number): Promise<SupplierHit[]>;
}

/* ─── Config ─────────────────────────────────────────────────────
   Exposed in exactly the shape requested in the brief:

     { "suppliers": { "cj": { "apiKey": "***", "enabled": true }, ... } }

   Stored, however, as flat `settings` rows — see lib/suppliers/config.ts
   for why.
   ─────────────────────────────────────────────────────────────── */
export interface SupplierConfigEntry {
  /* Masked on read for anything that leaves the server. The raw value
     never travels to the client. */
  apiKey: string;
  enabled: boolean;
}

export interface SupplierConfig {
  suppliers: Record<SupplierName, SupplierConfigEntry>;
}
