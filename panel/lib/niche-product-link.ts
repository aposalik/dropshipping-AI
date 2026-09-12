export type LinkStatus = 'suggested' | 'confirmed' | 'rejected';
export interface ShopifyCandidate { id: string; title: string; image?: string | null; storeId?: number; storeName?: string }
export interface RankedCandidate extends ShopifyCandidate { confidence: number; matchMethod: 'title' }

const STOP = new Set(['the', 'and', 'for', 'with', 'a', 'an', 'of', 'to', 'in', 'set', 'new']);
export function normalizeProductText(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function tokens(value: string): string[] { return normalizeProductText(value).split(' ').filter(token => token.length > 1 && !STOP.has(token)); }

export function createNicheProductKey(name: string, supplierSku?: string | null): string {
  const canonical = `${normalizeProductText(name)}|${normalizeProductText(supplierSku ?? '')}`;
  let first = 2166136261;
  let second = 2246822519;
  for (let index = 0; index < canonical.length; index++) {
    const code = canonical.charCodeAt(index);
    first = Math.imul(first ^ code, 16777619);
    second = Math.imul(second ^ code, 3266489917);
  }
  return `niche_${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`;
}

export function rankShopifyCandidates(name: string, candidates: ShopifyCandidate[]): RankedCandidate[] {
  const wanted = new Set(tokens(name));
  return candidates.map(candidate => {
    const offered = new Set(tokens(candidate.title));
    const overlap = [...wanted].filter(token => offered.has(token)).length;
    const union = new Set([...wanted, ...offered]).size || 1;
    const coverage = overlap / Math.max(1, wanted.size);
    const jaccard = overlap / union;
    const distinctive = [...wanted].filter(token => token.length >= 7);
    const distinctiveAgreement = distinctive.length ? distinctive.filter(token => offered.has(token)).length / distinctive.length : coverage;
    const confidence = Math.max(0, Math.min(1, coverage * 0.5 + jaccard * 0.25 + distinctiveAgreement * 0.25));
    return { ...candidate, confidence: Number(confidence.toFixed(4)), matchMethod: 'title' as const };
  }).sort((a, b) => b.confidence - a.confidence || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

export function canExposeSales(status: LinkStatus | null | undefined): boolean { return status === 'confirmed'; }
