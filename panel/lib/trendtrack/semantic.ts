import type { DiscoveryLane } from './workflow.ts';
import type { SemanticClusterHint, SupportingAd } from './types.ts';

export interface SemanticResearchAssistant {
  model: string;
  plan(niche: string, fallback: DiscoveryLane[]): Promise<DiscoveryLane[]>;
  cluster(niche: string, ads: SupportingAd[]): Promise<SemanticClusterHint[]>;
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

const SENTENCE_LIKE_SEARCH = /[?!]|^(?:tired|struggling|frustrated|need|discover|explore|check out|upgrade|transform|experience|uncover|revolutionize|get ahead)\b/i;

function cleanTerms(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map(item => typeof item === 'string' ? item.trim().replace(/\s+/g, ' ') : '')
    .filter(item => {
      const words = item.split(' ').filter(Boolean);
      return item.length >= 3 && item.length <= 60
        && words.length >= 2 && words.length <= 6
        && !SENTENCE_LIKE_SEARCH.test(item);
    }))].slice(0, 4);
}

const LANE_IDS: DiscoveryLane['id'][] = ['problem', 'category', 'emerging', 'proven', 'seasonal'];

/** Validate model output rather than trusting it. Missing/invalid lanes fall
 * back independently, so an AI formatting error never blocks research. */
export function parseSemanticPlan(payload: unknown, fallback: DiscoveryLane[]): DiscoveryLane[] {
  const root = object(payload);
  const rows = Array.isArray(root.lanes) ? root.lanes : [];
  const byId = new Map(rows.map(row => {
    const item = object(row);
    return [String(item.id), cleanTerms(item.terms)] as const;
  }));
  return LANE_IDS.map(id => {
    const prior = fallback.find(lane => lane.id === id)!;
    const terms = byId.get(id);
    if (!terms?.length) return prior;
    // Valid model output can still be commercially narrow. Preserve the
    // proven deterministic terms and interleave them with semantic additions.
    const merged: string[] = [];
    for (let index = 0; index < Math.max(prior.terms.length, terms.length); index += 1) {
      if (prior.terms[index]) merged.push(prior.terms[index]);
      if (terms[index]) merged.push(terms[index]);
    }
    return { ...prior, terms: [...new Set(merged)].slice(0, 4) };
  });
}

export function parseSemanticClusters(payload: unknown, allowedAdIds: Set<string>): SemanticClusterHint[] {
  const root = object(payload);
  const rows = Array.isArray(root.clusters) ? root.clusters : [];
  const claimed = new Set<string>();
  const result: SemanticClusterHint[] = [];
  for (const row of rows) {
    const item = object(row);
    const ids = Array.isArray(item.adIds)
      ? item.adIds.map(String).filter(id => allowedAdIds.has(id) && !claimed.has(id)).slice(0, 30)
      : [];
    const canonicalName = typeof item.canonicalName === 'string' ? item.canonicalName.trim().slice(0, 100) : '';
    if (!ids.length || canonicalName.length < 3) continue;
    ids.forEach(id => claimed.add(id));
    const nullable = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 160) : null;
    result.push({
      adIds: ids,
      canonicalName,
      mechanism: nullable(item.mechanism),
      problem: nullable(item.problem),
      category: nullable(item.category),
    });
  }
  return result.slice(0, 20);
}

async function chatJson(credential: string, model: string, prompt: string): Promise<unknown> {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: ['Bearer', credential].join(' '), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const data = await response.json().catch(() => ({})) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (!response.ok) throw new Error(data.error?.message || `Semantic assistant HTTP ${response.status}`);
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('Semantic assistant returned no JSON.');
  return JSON.parse(content);
}

export function createOpenAiSemanticAssistant(credential: string, model = 'gpt-4o-mini'): SemanticResearchAssistant {
  return {
    model,
    async plan(niche, fallback) {
      const payload = await chatJson(credential, model, `You plan Facebook ad product research for the niche "${niche}". Return JSON {"lanes":[{"id":"problem|category|emerging|proven|seasonal","terms":["..."]}]}. Include every id once and 2-4 concise physical-product keyword phrases per lane. Each term must be a 2-6 word noun phrase such as "automatic bottle washer" or "pet grooming tool". Do not write sentences, questions, hooks, calls to action, punctuation, or phrases such as "discover", "explore", "check out", "tired of", or "struggling with". Exclude digital products, apparel, consumables, supplements, medical claims and copyrighted brands.`);
      return parseSemanticPlan(payload, fallback);
    },
    async cluster(niche, ads) {
      const compact = ads.slice(0, 60).map(ad => ({ id: ad.id, headline: ad.headline, copy: ad.copy.slice(0, 280), domain: ad.domain, url: ad.landingPageUrl }));
      const payload = await chatJson(credential, model, `Group these ads into the same physical commercial product even when brands or wording differ. Never merge merely because products share a niche. Return JSON {"clusters":[{"adIds":["id"],"canonicalName":"generic product name","mechanism":"how it works","problem":"problem solved","category":"category"}]}. Use only supplied ids. Niche: ${niche}. Ads: ${JSON.stringify(compact)}`);
      return parseSemanticClusters(payload, new Set(compact.map(ad => ad.id)));
    },
  };
}
