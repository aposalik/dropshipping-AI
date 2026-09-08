import { execute } from '@/lib/db';

/* ═══════════════════════════════════════════════════════════════
   DOMAIN AGE (RDAP)

   The brand filter needs a registration date. RDAP is the modern
   replacement for WHOIS: JSON, no key, no scraping, and rdap.org
   bootstraps to the right registry per TLD.

   FAILS OPEN, ALWAYS. `null` means "unknown", and every caller must
   read that as "keep the product". An RDAP outage, a rate limit or a
   TLD with no RDAP service would otherwise silently empty the scan —
   the same class of bug as `adCount === 0` vs `null` in
   lib/ad-sources/types.ts, and far harder to notice here because the
   result looks like a legitimately strict filter.

   Registration dates do not change, so successful lookups are cached
   effectively forever. FAILURES ARE NOT CACHED, for the reason above.
   ═══════════════════════════════════════════════════════════════ */

const RDAP_BASE = 'https://rdap.org/domain/';

/* Registrable domain, roughly. Two-level public suffixes ("co.uk",
   "com.au") need three labels; everything else needs two. A wrong guess
   costs one useless lookup that resolves to `null`, not a wrong verdict. */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.nz',
  'co.za', 'com.br', 'com.mx', 'co.jp', 'co.in', 'com.tr', 'co.kr',
]);

export function registrableDomain(host: string): string {
  const d = host.toLowerCase().replace(/^www\./, '').split(':')[0];
  const parts = d.split('.').filter(Boolean);
  if (parts.length <= 2) return d;
  const lastTwo = parts.slice(-2).join('.');
  if (TWO_LEVEL_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

async function getCached(domain: string): Promise<number | null | undefined> {
  try {
    const r = await execute(
      'SELECT registered_at FROM niche_domain_age WHERE domain = ?',
      [domain],
    );
    const row = (r.rows as unknown as Record<string, unknown>[])?.[0];
    if (!row) return undefined;                      // never looked up
    if (row.registered_at === null) return null;     // looked up, no date available
    return new Date(String(row.registered_at)).getTime();
  } catch {
    return undefined;
  }
}

async function setCached(domain: string, iso: string | null): Promise<void> {
  try {
    await execute(
      `INSERT INTO niche_domain_age (domain, registered_at, checked_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(domain) DO UPDATE SET
         registered_at = excluded.registered_at, checked_at = excluded.checked_at`,
      [domain, iso],
    );
  } catch {
    /* Non-fatal. */
  }
}

/** Registration timestamp in ms, or null when unknown.
 *  NEVER throws — see the fail-open note above. */
export async function domainRegisteredMs(host: string): Promise<number | null> {
  const domain = registrableDomain(host);
  if (!domain || !domain.includes('.')) return null;

  const cached = await getCached(domain);
  if (cached !== undefined) return cached;

  try {
    const res = await fetch(`${RDAP_BASE}${encodeURIComponent(domain)}`, {
      headers: { Accept: 'application/rdap+json, application/json' },
      signal: AbortSignal.timeout(6_000),
    });
    /* 404 is a real answer ("not registered / not in RDAP") but not a
       date, and a 429 is transient. Neither gets cached as a verdict —
       only a parsed date does. */
    if (!res.ok) return null;

    const data = await res.json() as {
      events?: { eventAction?: string; eventDate?: string }[];
    };
    const reg = (data.events ?? []).find(
      e => e.eventAction === 'registration' || e.eventAction === 'creation',
    );
    if (!reg?.eventDate) {
      /* Answered, but carries no registration event. Cache the negative
         so we stop re-asking a registry that will keep saying the same
         thing. */
      await setCached(domain, null);
      return null;
    }

    const ms = new Date(reg.eventDate).getTime();
    if (isNaN(ms)) return null;
    await setCached(domain, new Date(ms).toISOString());
    return ms;
  } catch {
    return null;
  }
}

/** Age in whole days, or null when unknown. */
export async function domainAgeDays(host: string): Promise<number | null> {
  const ms = await domainRegisteredMs(host);
  if (ms === null) return null;
  return Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
}

/** Batch lookup with a wall-clock deadline. Domains that could not be
 *  resolved in budget are simply absent from the map — callers must
 *  treat absence as "unknown", never as "old". */
export async function domainAgeBatch(
  hosts: string[], deadlineMs: number, concurrency = 6,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const queue = [...new Set(hosts.map(registrableDomain).filter(d => d.includes('.')))];
  let cursor = 0;

  async function worker() {
    while (cursor < queue.length && Date.now() < deadlineMs) {
      const d = queue[cursor++];
      const age = await domainAgeDays(d);
      if (age !== null) out.set(d, age);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, worker),
  );
  return out;
}
