import Anthropic from '@anthropic-ai/sdk';
import { execute, getSetting } from '@/lib/db';
import type { CountryCode } from '@/lib/ad-sources/types';

/* ═══════════════════════════════════════════════════════════════
   QUERY LOCALIZATION

   The highest-risk failure mode in the whole market-gap feature:

     Searching "posture corrector" in the German Ad Library returns
     ~nothing EVEN WHEN the product sells well there, because German
     advertisers write "Haltungskorrektur". A naive implementation
     therefore reports Germany as a virgin market for most products,
     and every one of those gaps is false.

   Two independent defences (PLAN §3.3). This file is the first:
   translate the product noun into what a local advertiser would
   actually write. The second is image-hash matching in market-gap.ts,
   which catches what translation misses — a creative crosses borders
   unchanged even when every word around it is rewritten.

   Neither alone is sufficient. Translation misses brand-name and
   coined-term products; hashing misses re-shot creatives.
   ═══════════════════════════════════════════════════════════════ */

/* English-speaking markets need no translation — asking Haiku to
   "translate" into en-GB burns a call and invites drift. */
export const NATIVE_ENGLISH: CountryCode[] = ['US', 'GB', 'AU', 'CA'];

const LANGUAGE: Record<CountryCode, string> = {
  US: 'English (US)',
  GB: 'English (UK)',
  AU: 'English (Australian)',
  CA: 'English (Canadian)',
  DE: 'German',
  FR: 'French',
};

export type LocalizedTerms = Record<string, Partial<Record<CountryCode, string[]>>>;

async function claudeKey(): Promise<string> {
  const key = await getSetting('claude_api_key');
  if (!key) throw new Error('Claude API key not configured — add it in Settings');
  return key;
}

/* ─── Cache ──────────────────────────────────────────────────────
   Products repeat heavily across nights, and a translation does not
   go stale. Cache hits make the nightly localize step effectively
   free after the first week.
   ─────────────────────────────────────────────────────────────── */

async function readCache(
  queries: string[], countries: CountryCode[],
): Promise<LocalizedTerms> {
  const out: LocalizedTerms = {};
  if (!queries.length) return out;

  try {
    const placeholders = queries.map(() => '?').join(',');
    const rows = (await execute(
      `SELECT query, country, terms_json FROM niche_localized_terms
       WHERE query IN (${placeholders})`,
      queries,
    )).rows as unknown as { query: string; country: string; terms_json: string }[];

    for (const r of rows) {
      const c = r.country as CountryCode;
      if (!countries.includes(c)) continue;
      (out[r.query] ??= {})[c] = JSON.parse(r.terms_json) as string[];
    }
  } catch { /* miss */ }

  return out;
}

async function writeCache(terms: LocalizedTerms): Promise<void> {
  for (const [query, byCountry] of Object.entries(terms)) {
    for (const [country, list] of Object.entries(byCountry)) {
      try {
        await execute(
          `INSERT INTO niche_localized_terms (query, country, terms_json)
           VALUES (?, ?, ?)
           ON CONFLICT(query, country) DO UPDATE SET terms_json = excluded.terms_json`,
          [query, country, JSON.stringify(list)],
        );
      } catch { /* non-fatal */ }
    }
  }
}

/* ─── Main entry point ───────────────────────────────────────── */

/**
 * One Haiku call for the whole batch (~$0.01/night), not one per
 * product-country. Anything already cached is excluded from the
 * prompt, so steady-state cost trends to zero.
 *
 * Never throws: on any failure the English query is returned for every
 * country. That degrades gracefully into "more false gaps", which the
 * image-hash pass then catches — as opposed to killing the night's run.
 */
export async function localizeQueries(
  queries: string[], countries: CountryCode[],
): Promise<LocalizedTerms> {
  const unique = [...new Set(queries.map(q => q.toLowerCase().trim()).filter(Boolean))];
  const result: LocalizedTerms = {};

  /* English markets resolve locally. */
  const englishTargets = countries.filter(c => NATIVE_ENGLISH.includes(c));
  for (const q of unique) {
    result[q] = {};
    for (const c of englishTargets) result[q][c] = [q];
  }

  const foreign = countries.filter(c => !NATIVE_ENGLISH.includes(c));
  if (!foreign.length || !unique.length) return result;

  /* Merge in cache, then ask only about what is still missing. */
  const cached = await readCache(unique, foreign);
  for (const [q, byCountry] of Object.entries(cached)) {
    Object.assign(result[q] ??= {}, byCountry);
  }

  const missing = unique.filter(q => foreign.some(c => !result[q]?.[c]));
  if (!missing.length) return result;

  try {
    const client = new Anthropic({ apiKey: await claudeKey() });
    const langs = foreign.map(c => `${c} (${LANGUAGE[c]})`).join(', ');

    const res = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2000,
      messages: [{
        role: 'user',
        content:
`For each product below, give the search terms a LOCAL DROPSHIPPING ADVERTISER would actually write in their Facebook ad in each market. Not a literal dictionary translation — the phrase real sellers use.

Markets: ${langs}

Products:
${missing.map((q, i) => `${i + 1}. ${q}`).join('\n')}

Return ONLY valid JSON, no prose, this exact shape:
{"<product>": {"${foreign[0]}": ["term1", "term2"]${foreign[1] ? `, "${foreign[1]}": ["term1", "term2"]` : ''}}}

Rules:
- 2 terms per product per market, most common first
- keep them short, like a real ad headline noun phrase
- if a product is a coined brand name with no local equivalent, return it unchanged`,
      }],
    });

    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map(b => b.text).join('');

    /* Haiku occasionally wraps JSON in a fence despite instructions. */
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      const parsed = JSON.parse(text.slice(start, end + 1)) as LocalizedTerms;
      const fresh: LocalizedTerms = {};

      for (const q of missing) {
        const got = parsed[q] ?? parsed[q.toLowerCase()];
        if (!got) continue;
        for (const c of foreign) {
          const list = got[c];
          if (Array.isArray(list) && list.length) {
            const clean = list.map(String).filter(Boolean).slice(0, 2);
            if (clean.length) {
              (result[q] ??= {})[c] = clean;
              (fresh[q] ??= {})[c] = clean;
            }
          }
        }
      }
      await writeCache(fresh);
    }
  } catch { /* fall through to the English fallback below */ }

  /* Anything still unresolved falls back to English. Marked implicitly
     by being identical to the source query — market-gap.ts lowers
     confidence when it sees this, so a translation failure shows up as
     'medium confidence', never as a clean GO. */
  for (const q of unique) {
    for (const c of foreign) {
      (result[q] ??= {})[c] ??= [q];
    }
  }

  return result;
}

/** True when localization did not actually happen for this market —
 *  the caller should downgrade confidence rather than trust a 0. */
export function isFallbackTerm(query: string, terms: string[]): boolean {
  return terms.length === 1 && terms[0].toLowerCase().trim() === query.toLowerCase().trim();
}
