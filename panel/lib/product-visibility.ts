import { createHash } from 'node:crypto';

export type ProductVisibilitySource = 'facebook' | 'tiktok' | 'trendtrack';

export interface ProductIdentityInput {
  name: string;
  source?: ProductVisibilitySource;
  productUrl?: string | null;
  supplierKey?: string | null;
  imageDhash?: string | null;
  category?: string | null;
  functionText?: string | null;
}

export interface ProductIdentity {
  source: ProductVisibilitySource | null;
  urlHash: string | null;
  supplierKey: string | null;
  imageDhash: string | null;
  titleFingerprint: string;
  semanticFingerprint: string | null;
}

const GENERIC = new Set([
  'a', 'an', 'and', 'best', 'buy', 'for', 'free', 'get', 'new', 'of', 'official',
  'portable', 'premium', 'product', 'pro', 'sale', 'shop', 'the', 'this', 'viral',
  'with', '2025', '2026',
]);

function tokens(value: string): string[] {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/)
    .filter(token => token.length >= 2 && !GENERIC.has(token));
}

function fingerprint(value: string): string {
  return [...new Set(tokens(value))].sort().join('-');
}

function shortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function normalizedProductUrl(value: string): string {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return `${url.hostname.toLowerCase()}${path.toLowerCase()}`;
  } catch {
    return '';
  }
}

function normalizedDhash(value?: string | null): string | null {
  const clean = String(value ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
  return clean.length === 16 ? clean : null;
}

export function buildProductIdentity(input: ProductIdentityInput): ProductIdentity {
  const url = normalizedProductUrl(String(input.productUrl ?? ''));
  const supplierKey = String(input.supplierKey ?? '').trim().toLowerCase() || null;
  const semantic = fingerprint(`${input.category ?? ''} ${input.functionText ?? ''}`);
  return {
    source: input.source ?? null,
    urlHash: url ? shortHash(url) : null,
    supplierKey,
    imageDhash: normalizedDhash(input.imageDhash),
    titleFingerprint: fingerprint(input.name),
    semanticFingerprint: semantic || null,
  };
}

function hammingHex(left: string, right: string): number {
  let distance = 0;
  for (let index = 0; index < left.length; index += 1) {
    let bits = Number.parseInt(left[index], 16) ^ Number.parseInt(right[index], 16);
    while (bits) { distance += bits & 1; bits >>>= 1; }
  }
  return distance;
}

function overlap(left: string, right: string): number {
  const a = new Set(left.split('-').filter(Boolean));
  const b = new Set(right.split('-').filter(Boolean));
  if (!a.size || !b.size) return 0;
  const shared = [...a].filter(token => b.has(token)).length;
  return shared / Math.min(a.size, b.size);
}

/** Conservative identity match: a title alone never suppresses a result. */
export function matchesProductIdentity(hidden: ProductIdentity, incoming: ProductIdentity): boolean {
  if (hidden.urlHash && incoming.urlHash && hidden.urlHash === incoming.urlHash) return true;
  if (hidden.supplierKey && incoming.supplierKey && hidden.supplierKey === incoming.supplierKey) return true;

  const titleOverlap = overlap(hidden.titleFingerprint, incoming.titleFingerprint);
  if (hidden.imageDhash && incoming.imageDhash
      && hammingHex(hidden.imageDhash, incoming.imageDhash) <= 10
      && titleOverlap >= 0.5) return true;

  const conflictingUrl = Boolean(hidden.urlHash && incoming.urlHash && hidden.urlHash !== incoming.urlHash);
  const conflictingSupplier = Boolean(
    hidden.supplierKey && incoming.supplierKey && hidden.supplierKey !== incoming.supplierKey,
  );
  const conflictingImage = Boolean(
    hidden.imageDhash && incoming.imageDhash && hammingHex(hidden.imageDhash, incoming.imageDhash) > 10,
  );
  if (conflictingUrl || conflictingSupplier || conflictingImage) return false;

  return Boolean(
    hidden.titleFingerprint && hidden.titleFingerprint === incoming.titleFingerprint
    && hidden.semanticFingerprint && incoming.semanticFingerprint
    && hidden.semanticFingerprint === incoming.semanticFingerprint,
  );
}

export function visibilityIsActive(expiresAt: string | null, now = new Date()): boolean {
  if (!expiresAt) return true;
  const expires = Date.parse(expiresAt);
  return Number.isFinite(expires) && expires > now.getTime();
}
