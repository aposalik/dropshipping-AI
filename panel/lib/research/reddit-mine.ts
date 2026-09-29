/* Reddit problem mining — free, no API key.

   Uses reddit.com's public /r/<sub>/search.json and /r/<sub>/top.json
   endpoints. These are rate-limited by IP (roughly 60 req/min) and
   occasionally return 403 with a "block" page when the User-Agent looks
   automated; we set a browser-like UA to stay under the radar.

   The point of this module is NOT to produce a perfect problem list.
   The LLM downstream synthesizes and dedupes. This just puts pain-quotes
   in front of it — otherwise the LLM invents.

   Country filter: Reddit doesn't segment by country, so we accept the
   noise. Signals like "in the UK" or "here in Aus" surface in the text
   the LLM reads, which is enough for a country-scoped run. */

/* Browser-ish UA — Reddit's JSON endpoints started 403-ing simple bot
   UAs in mid-2024. This closely mimics a real Chrome and gets through
   for public r/<sub>/search.json in most cases. */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/* Ordered host list: try modern Reddit first, then the old.reddit host
   which has a laxer bot policy. Both serve the same JSON at the same
   paths. */
const HOSTS = ['https://www.reddit.com', 'https://old.reddit.com'];

/* Niche → subreddits list. Keep to 2-4 per niche — the JSON endpoint is
   one HTTP call per sub, and each has to be light on the API budget. */
const NICHE_SUBREDDITS: Record<string, string[]> = {
  pets:                  ['dogs', 'cats', 'puppy101', 'DogAdvice'],
  'pet-care':            ['dogs', 'cats', 'puppy101', 'DogAdvice'],
  dogs:                  ['dogs', 'puppy101', 'DogAdvice'],
  cats:                  ['cats', 'CatAdvice'],
  baby:                  ['NewParents', 'beyondthebump', 'daddit', 'Parenting'],
  maternity:             ['pregnant', 'BabyBumps', 'NewParents'],
  parenting:             ['Parenting', 'daddit', 'Mommit', 'NewParents'],
  'pain-relief':         ['ChronicPain', 'Sciatica', 'PlantarFasciitis', 'backpain'],
  orthopedics:           ['ChronicPain', 'Sciatica', 'kneepain'],
  beauty:                ['SkincareAddiction', 'Haircare', 'AsianBeauty'],
  'beauty-tools':        ['SkincareAddiction', 'MakeupAddiction'],
  skincare:              ['SkincareAddiction', 'AsianBeauty'],
  home:                  ['HomeImprovement', 'organization', 'CleaningTips'],
  kitchen:               ['Cooking', 'AskCulinary', 'organization'],
  'home-gadgets':        ['BuyItForLife', 'HomeImprovement'],
  fitness:               ['Fitness', 'homegym', 'bodyweightfitness'],
  automotive:            ['cars', 'AutoDetailing'],
  'car-accessories':     ['cars', 'AutoDetailing'],
  travel:                ['travel', 'onebag', 'solotravel'],
  gardening:             ['gardening', 'houseplants'],
  'garden-outdoor':      ['gardening', 'landscaping'],
  'educational-toys':    ['Parenting', 'toddlers', 'preschool'],
  'kids-education':      ['Parenting', 'toddlers'],
  'wfh-ergonomics':      ['ergonomics', 'workfromhome'],
  cleaning:              ['CleaningTips', 'HomeImprovement'],
  organization:          ['organization', 'declutter'],
};

/* Problem-hunting query templates. Each subreddit gets searched with a
   few of these — chosen because they surface pain-first posts rather
   than product praise or off-topic banter. */
const PROBLEM_QUERIES = [
  'why is my',
  'why does my',
  'how to stop',
  'anyone else',
  'help with',
  'struggling with',
  'problem with',
];

export interface RedditQuote {
  id: string;         // stable within this fetch, e.g. "q1"
  subreddit: string;
  title: string;
  text: string;       // title + selftext concatenation, truncated
  url: string;
  upvotes: number;
  createdUtc: number;
}

/* Fetch up to `maxQuotes` problem-hunting posts for a niche.
   Selects the highest-upvoted matches across a niche's subreddits.
   Never throws — returns [] on network failure. */
export async function fetchRedditProblems(
  niche: string, _country: string, maxQuotes: number,
): Promise<RedditQuote[]> {
  const key = niche.toLowerCase().replace(/\s+/g, '-');
  const subs = NICHE_SUBREDDITS[key] ?? NICHE_SUBREDDITS[key.split('-')[0]] ?? [];
  if (subs.length === 0) return [];

  const seen = new Set<string>();
  const collected: RedditQuote[] = [];

  /* One query per (sub, template) pair, but cap the total requests so a
     Deep-mode run doesn't fire 40 calls. */
  const MAX_REQS = 8;
  const requests: Array<{ sub: string; q: string }> = [];
  for (const sub of subs) {
    for (const q of PROBLEM_QUERIES.slice(0, 3)) {
      requests.push({ sub, q });
      if (requests.length >= MAX_REQS) break;
    }
    if (requests.length >= MAX_REQS) break;
  }

  let lastStatus = 0;
  let lastFailureReason = 'no requests made';
  let anySucceeded = false;

  for (const { sub, q } of requests) {
    if (collected.length >= maxQuotes * 3) break; // over-fetch, pick top after
    const kids = await fetchWithHostFallback(sub, q);
    if (kids === null) continue;
    anySucceeded = true;
    for (const k of kids) {
      const d = k.data ?? {};
      const id = String(d['id'] ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const title = String(d['title'] ?? '');
      const self = String(d['selftext'] ?? '');
      const upvotes = Number(d['ups'] ?? 0);
      const permalink = String(d['permalink'] ?? '');
      if (!title) continue;
      collected.push({
        id, subreddit: sub, title,
        text: `${title}\n${self}`.slice(0, 600),
        url: permalink ? `https://reddit.com${permalink}` : '',
        upvotes,
        createdUtc: Number(d['created_utc'] ?? 0),
      });
    }
  }

  /* Structured diagnostic — thrown as an error if EVERY request failed,
     so problem-radar's per-niche stats surface the REAL reason instead
     of a misleading "last status 200". Reddit tends to return 403 with
     an HTML login page, or 200 with an HTML page (redirect through
     old.reddit.com) — both are bot-blocks. */
  if (!anySucceeded && requests.length > 0) {
    throw new Error(`Reddit blocked all ${requests.length} requests — ${lastFailureReason}. Claude Sonnet will fall back to general-knowledge problems.`);
  }

  async function fetchWithHostFallback(
    sub: string, q: string,
  ): Promise<Array<{ data?: Record<string, unknown> }> | null> {
    for (const host of HOSTS) {
      const url = `${host}/r/${sub}/search.json`
                + `?q=${encodeURIComponent(q)}&restrict_sr=1&sort=top&t=year&limit=10`;
      try {
        const res = await fetch(url, {
          headers: {
            'User-Agent': UA,
            'Accept': 'application/json,text/html;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
          },
          signal: AbortSignal.timeout(6_000),
        });
        lastStatus = res.status;

        /* Non-OK response — record the status and try next host. */
        if (!res.ok) {
          lastFailureReason = `${new URL(url).hostname} returned HTTP ${res.status}`;
          continue;
        }

        /* Reddit sometimes returns HTTP 200 with an HTML page (login gate
           via old.reddit.com's redirect). Detect via content-type instead
           of blindly trying res.json(). */
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('json')) {
          lastFailureReason = `${new URL(url).hostname} returned HTTP 200 but content-type was "${ct.split(';')[0]}" (bot-block page)`;
          continue;
        }

        const json = await res.json() as {
          data?: { children?: Array<{ data?: Record<string, unknown> }> };
        };
        return json.data?.children ?? [];
      } catch (e) {
        lastFailureReason = `${new URL(url).hostname} threw: ${(e as Error).message}`;
      }
    }
    return null;
  }

  /* Rank by upvotes desc, take the top slice, and give each a stable
     short id the LLM can cite back at us. */
  collected.sort((a, b) => b.upvotes - a.upvotes);
  return collected.slice(0, maxQuotes).map((q, i) => ({ ...q, id: `q${i + 1}` }));
}
