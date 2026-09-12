import type { WinningCandidate } from '@/lib/trendtrack/types';
import type { MetaProduct } from '@/lib/niche-analyze';
import type { TikTokProduct } from '@/lib/tiktok-analyze';
import type { VisibilityProductInput } from '@/lib/product-visibility-store';

type NicheVisibilityProduct = MetaProduct & {
  platform?: 'facebook' | 'tiktok';
  tiktok?: TikTokProduct | null;
};

export function nicheVisibilityInput(product: NicheVisibilityProduct): VisibilityProductInput {
  const source = product.platform === 'tiktok' ? 'tiktok' : 'facebook';
  const supplier = product.supplier?.matched && product.supplier.pid
    ? `${product.supplier.supplier ?? 'supplier'}:${product.supplier.pid}`
    : null;
  return {
    source,
    name: product.name,
    /* A TikTok video URL identifies one post, not the physical product. */
    productUrl: source === 'facebook' ? product.storeLink : null,
    supplierKey: supplier,
    imageDhash: product.imageHash ?? null,
    imageUrl: product.image || null,
    category: product.tiktok?.productCategory ?? null,
    functionText: product.tiktok
      ? `${product.tiktok.productFunction ?? ''} ${product.tiktok.problemSolved ?? ''}`
      : product.productQuery,
  };
}

export function tiktokVisibilityInput(product: TikTokProduct): VisibilityProductInput {
  return {
    source: 'tiktok',
    name: product.name,
    productUrl: null,
    supplierKey: null,
    imageDhash: null,
    imageUrl: product.image || null,
    category: product.productCategory,
    functionText: `${product.productFunction} ${product.problemSolved}`,
  };
}

export function trendTrackVisibilityInput(candidate: WinningCandidate): VisibilityProductInput {
  return {
    source: 'trendtrack',
    name: candidate.name,
    productUrl: candidate.landingPageUrl,
    supplierKey: null,
    imageDhash: null,
    imageUrl: candidate.imageUrl,
    category: candidate.niche,
    functionText: `${candidate.problem ?? ''} ${candidate.angle ?? ''}`,
  };
}
