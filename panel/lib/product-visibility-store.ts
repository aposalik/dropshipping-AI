import { execute } from '@/lib/db';
import { hashWithCache } from '@/lib/image-hash';
import {
  buildProductIdentity,
  matchesProductIdentity,
  type ProductIdentity,
  type ProductIdentityInput,
  type ProductVisibilitySource,
} from '@/lib/product-visibility';

export interface VisibilityProductInput extends ProductIdentityInput {
  source: ProductVisibilitySource;
  imageUrl?: string | null;
}

interface VisibilityRow {
  id: number;
  mode: 'seen' | 'hidden';
  source: ProductVisibilitySource;
  url_hash: string | null;
  supplier_key: string | null;
  image_dhash: string | null;
  title_fingerprint: string;
  semantic_fingerprint: string | null;
}

function rowIdentity(row: VisibilityRow): ProductIdentity {
  return {
    source: row.source,
    urlHash: row.url_hash,
    supplierKey: row.supplier_key,
    imageDhash: row.image_dhash,
    titleFingerprint: row.title_fingerprint,
    semanticFingerprint: row.semantic_fingerprint,
  };
}

async function activeRows(userId: number): Promise<VisibilityRow[]> {
  const result = await execute(
    `SELECT id, mode, source, url_hash, supplier_key, image_dhash,
            title_fingerprint, semantic_fingerprint
       FROM niche_product_visibility
      WHERE user_id = ? AND datetime(expires_at) > datetime('now')`,
    [userId],
  );
  return result.rows as unknown as VisibilityRow[];
}

async function identityWithImage(input: VisibilityProductInput): Promise<ProductIdentity> {
  let imageDhash = input.imageDhash ?? null;
  if (!imageDhash && input.imageUrl) {
    try { imageDhash = await hashWithCache(input.imageUrl); } catch { /* Other signals remain useful. */ }
  }
  return buildProductIdentity({ ...input, imageDhash });
}

/**
 * Filter a newly generated run. Explicit hides apply across all engines;
 * automatic seen rows only deduplicate the same engine so Meta and TikTok can
 * still cross-validate the same product in one run.
 */
export async function filterSeenProducts<T>(
  userId: number,
  source: ProductVisibilitySource,
  products: T[],
  inputFor: (product: T) => VisibilityProductInput,
): Promise<{ fresh: T[]; skipped: number }> {
  if (!products.length) return { fresh: [], skipped: 0 };
  const rows = (await activeRows(userId)).filter(row => row.mode === 'hidden' || row.source === source);
  if (!rows.length) return { fresh: products, skipped: 0 };
  const identities = rows.map(rowIdentity);

  const fresh: T[] = [];
  for (const product of products) {
    const input = inputFor(product);
    let identity = buildProductIdentity(input);
    let matched = identities.some(saved => matchesProductIdentity(saved, identity));
    if (!matched && input.imageUrl && identities.some(saved => saved.imageDhash)) {
      identity = await identityWithImage(input);
      matched = identities.some(saved => matchesProductIdentity(saved, identity));
    }
    if (!matched) fresh.push(product);
  }
  return { fresh, skipped: products.length - fresh.length };
}

/** Explicit 30-day hides also apply to restored/current persisted runs. */
export async function filterExplicitlyHiddenProducts<T>(
  userId: number,
  products: T[],
  inputFor: (product: T) => VisibilityProductInput,
): Promise<T[]> {
  if (!products.length) return [];
  const rows = (await activeRows(userId)).filter(row => row.mode === 'hidden');
  if (!rows.length) return products;
  const identities = rows.map(rowIdentity);
  const visible: T[] = [];
  for (const product of products) {
    const input = inputFor(product);
    let identity = buildProductIdentity(input);
    let matched = identities.some(saved => matchesProductIdentity(saved, identity));
    if (!matched && input.imageUrl && identities.some(saved => saved.imageDhash)) {
      identity = await identityWithImage(input);
      matched = identities.some(saved => matchesProductIdentity(saved, identity));
    }
    if (!matched) visible.push(product);
  }
  return visible;
}

export async function rememberProduct(
  userId: number,
  mode: 'seen' | 'hidden',
  input: VisibilityProductInput,
): Promise<ProductIdentity> {
  const identity = await identityWithImage(input);
  if (!identity.urlHash && !identity.supplierKey && !identity.imageDhash
      && !(identity.titleFingerprint && identity.semanticFingerprint)) {
    throw new Error('This product does not have enough identity evidence to hide safely.');
  }

  const rows = await activeRows(userId);
  const existing = rows.find(row =>
    (mode === 'hidden' || (row.mode === 'seen' && row.source === input.source))
    && matchesProductIdentity(rowIdentity(row), identity),
  );
  const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
  if (existing) {
    await execute(
      `UPDATE niche_product_visibility
          SET mode = ?, source = ?, url_hash = COALESCE(?, url_hash),
              supplier_key = COALESCE(?, supplier_key), image_dhash = COALESCE(?, image_dhash),
              title_fingerprint = ?, semantic_fingerprint = COALESCE(?, semantic_fingerprint),
              created_at = datetime('now'), expires_at = ?
        WHERE id = ?`,
      [mode, input.source, identity.urlHash, identity.supplierKey, identity.imageDhash,
        identity.titleFingerprint, identity.semanticFingerprint, expiresAt, existing.id],
    );
  } else {
    await execute(
      `INSERT INTO niche_product_visibility
        (user_id, mode, source, url_hash, supplier_key, image_dhash,
         title_fingerprint, semantic_fingerprint, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId, mode, input.source, identity.urlHash, identity.supplierKey,
        identity.imageDhash, identity.titleFingerprint, identity.semanticFingerprint, expiresAt],
    );
  }
  await execute("DELETE FROM niche_product_visibility WHERE datetime(expires_at) <= datetime('now')");
  return identity;
}

export async function rememberShownProducts<T>(
  userId: number,
  products: T[],
  inputFor: (product: T) => VisibilityProductInput,
): Promise<void> {
  for (const product of products) {
    try {
      const input = inputFor(product);
      /* Automatic seen rows stay cheap: use hashes already computed by the
         scraper, but do not fetch every remote image just to deduplicate. */
      await rememberProduct(userId, 'seen', { ...input, imageUrl: null });
    } catch { /* Dedup must never make a successful paid run fail. */ }
  }
}
