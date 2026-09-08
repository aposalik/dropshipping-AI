import { CJ_BASE, getCjAccessToken } from '@/lib/cj';
import type { ParsedTemplate } from '@/lib/copy-agent';

export interface SupplierReviewProduct {
  vendor?: string;
  variants: { sku?: string; title?: string }[];
}

export interface SupplierReview {
  sourceId: string;
  name: string;
  date: string;
  rating: number;
  text: string;
}

export interface SupplierReviewResult {
  source: 'CJ' | null;
  supplierProductId: string | null;
  reviews: SupplierReview[];
  reason?: string;
}

interface CjComment {
  commentId?: string | number;
  comment?: string;
  commentUser?: string;
  score?: string | number;
  commentDate?: string;
}

function cjOk(data: { code?: string | number }): boolean {
  return String(data.code) === '200';
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeDate(value: unknown): string {
  const raw = cleanText(value, 40);
  if (!raw) return '';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() > Date.now()) return '';
  return raw;
}

function safeRating(value: unknown): number | null {
  const rating = Number(value);
  if (!Number.isFinite(rating) || rating < 0 || rating > 5) return null;
  return Math.round(rating * 2) / 2;
}

export async function fetchSupplierReviews(
  product: SupplierReviewProduct,
  limit = 8,
): Promise<SupplierReviewResult> {
  const cjSku = product.variants
    .map(variant => cleanText(variant.sku, 100))
    .find(sku => /^CJ[A-Z0-9]+$/i.test(sku));

  if (!cjSku && !/^CJ$/i.test(product.vendor?.trim() ?? '')) {
    return { source: null, supplierProductId: null, reviews: [], reason: 'Product is not linked to a supported supplier' };
  }
  if (!cjSku) {
    return { source: 'CJ', supplierProductId: null, reviews: [], reason: 'CJ product has no resolvable variant SKU' };
  }

  const token = await getCjAccessToken();
  if (!token) {
    return { source: 'CJ', supplierProductId: null, reviews: [], reason: 'CJ authentication is not configured' };
  }

  const detailRes = await fetch(
    `${CJ_BASE}/v1/product/query?variantSku=${encodeURIComponent(cjSku)}`,
    {
      headers: { 'CJ-Access-Token': token },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!detailRes.ok) throw new Error(`CJ product lookup failed: HTTP ${detailRes.status}`);
  const detail = await detailRes.json() as {
    code?: string | number;
    message?: string;
    data?: { pid?: string; id?: string };
  };
  if (!cjOk(detail)) throw new Error(`CJ product lookup failed: ${detail.message ?? detail.code}`);
  const pid = cleanText(detail.data?.pid ?? detail.data?.id, 200);
  if (!pid) {
    return { source: 'CJ', supplierProductId: null, reviews: [], reason: 'CJ SKU did not resolve to a product' };
  }

  const commentsRes = await fetch(
    `${CJ_BASE}/v1/product/productComments?pid=${encodeURIComponent(pid)}&pageNum=1&pageSize=${Math.min(30, Math.max(limit, 1))}`,
    {
      headers: { 'CJ-Access-Token': token },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!commentsRes.ok) throw new Error(`CJ review lookup failed: HTTP ${commentsRes.status}`);
  const comments = await commentsRes.json() as {
    code?: string | number;
    message?: string;
    data?: { list?: CjComment[] } | CjComment[];
  };
  if (!cjOk(comments)) throw new Error(`CJ review lookup failed: ${comments.message ?? comments.code}`);
  const list = Array.isArray(comments.data) ? comments.data : comments.data?.list ?? [];

  const seen = new Set<string>();
  const reviews: SupplierReview[] = [];
  for (const item of list) {
    const text = cleanText(item.comment, 1000);
    const rating = safeRating(item.score);
    if (!text || rating === null) continue;
    const sourceId = cleanText(item.commentId, 100) || `${reviews.length + 1}`;
    if (seen.has(sourceId)) continue;
    seen.add(sourceId);
    reviews.push({
      sourceId,
      name: cleanText(item.commentUser, 80) || 'CJ customer',
      date: safeDate(item.commentDate),
      rating,
      // Preserve the public supplier review's words. Escaping prevents a
      // supplier payload from becoming executable richtext in the theme.
      text: `<p>${escapeHtml(text)}</p>`,
    });
    if (reviews.length >= limit) break;
  }

  return {
    source: 'CJ',
    supplierProductId: pid,
    reviews,
    reason: reviews.length ? undefined : 'The exact CJ supplier product has no reviews',
  };
}

function reviewBlockId(sourceId: string, index: number): string {
  const safe = sourceId.replace(/[^a-zA-Z0-9]/g, '').slice(-18);
  return `supplier_${safe || index + 1}`;
}

export function injectSupplierReviews(
  templates: ParsedTemplate[],
  result: SupplierReviewResult,
): number {
  if (!result.source || result.reviews.length === 0) return 0;
  const average = Math.round(
    result.reviews.reduce((sum, review) => sum + review.rating, 0) /
      result.reviews.length * 10,
  ) / 10;
  let sections = 0;

  for (const template of templates) {
    for (const section of Object.values(template.sections)) {
      if (section.type !== 'custom-customer-reviews') continue;
      section.settings ??= {};
      section.settings.overall_rating = average;
      section.settings.count_text = `${result.reviews.length} reviews imported from ${result.source}`;
      section.settings.show_write_button = false;
      section.settings.show_filter_icon = false;
      section.blocks = {};
      section.block_order = [];

      result.reviews.forEach((review, index) => {
        let id = reviewBlockId(review.sourceId, index);
        while (section.blocks![id]) id = `${id}_${index + 1}`;
        section.blocks![id] = {
          type: 'review',
          settings: {
            name: review.name,
            date: review.date,
            rating: review.rating,
            verified: false,
            text: review.text,
          },
        };
        section.block_order!.push(id);
      });
      sections++;
    }
  }

  return sections;
}
