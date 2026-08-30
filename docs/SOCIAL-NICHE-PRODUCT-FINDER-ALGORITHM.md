# Social Niche Product Finder — Algorithm Specification

**Status:** Implementation-ready design  
**Primary objective:** Find physical products after real demand begins but before seller and advertiser saturation.  
**Initial market:** United States. Add the UK, Germany, and France after the US pipeline is calibrated.  
**Primary sources:** TikTok Shop, TikTok search/videos/comments, Meta Ad Library, Instagram Reels, Reddit, Amazon, and suppliers.

## 1. Core doctrine

The finder must optimize for **early validated demand**, not maximum popularity.

It must not treat any of the following as a winning-product signal by itself:

- Large lifetime view counts
- TikTok Creative Center trending hashtags
- `#TikTokMadeMeBuyIt`, `#AmazonFinds`, or similar affiliate-heavy hashtags
- TikTok Shop bestseller rank
- Total Amazon review count
- A single viral creator
- A high blended “virality score”

Two inversions are mandatory:

1. Mega shopping hashtags are a **saturation penalty**, not a discovery seed.
2. TikTok Creative Center is excluded because advertiser-side hashtag adoption is too late and too noisy for early product discovery.

The target pattern is:

```text
young listing or fresh problem signal
+ accelerating purchase/view velocity
+ several unrelated small creators
+ purchase-intent comments
+ sustained but thin advertiser presence
+ few sellers and weak marketplace ownership
+ profitable landed economics
= candidate worth testing
```

## 2. Source roles

Every source has one job. The system must not confuse attention, buying, competition, and supply.

| Source | Role | Cadence | Can create a candidate? |
|---|---|---:|---|
| TikTok Shop | Purchase-side discovery and seller headroom | Daily | Yes |
| Meta Ad Library | Fresh-advertiser discovery and profitability proxy | Daily | Yes |
| TikTok search/videos/comments | Problem discovery, creator independence, purchase intent | Daily/weekly | Yes |
| Reddit | Problem discovery and unmet-needs clustering | Daily/weekly | Problem opportunity only |
| Instagram Reels | Cross-platform confirmation and creator dispersion | After candidate exists | Normally no |
| Amazon | Demand velocity, listing age, brand concentration | After candidate exists | No |
| AliExpress/CJ/1688 | Supply availability, cost, seller velocity | Weekly/after candidate | Watch only |
| Shopify storefronts | Competitor catalog monitoring from known domains | After Meta discovery | No |

Recommended adapters at the time of design:

- TikTok Shop: `apivault_labs/tiktok-shop-scraper`
- TikTok search/video: `trakk/tiktok-video-scraper`
- Meta Ads: `apify/facebook-ads-scraper`
- Instagram discovery/verification: `apify/instagram-search-scraper`
- Amazon: existing project Amazon integration, with a replaceable Apify adapter if necessary
- Reddit: official Reddit API when available; an Apify adapter only as a fallback

Actor IDs belong in configuration, never business logic. Every source must implement a common adapter contract so an unreliable actor can be replaced without changing the pipeline.

```python
class ScraperAdapter(Protocol):
    source: str
    actor_id: str

    def health_check(self) -> bool: ...
    def fetch(self, query: "SourceQuery") -> list[dict]: ...
    def normalize(self, raw: dict) -> list["Observation"]: ...
```

## 3. Canonical data model

Product identity must be solved before scoring. Marketing aliases are not separate products.

### 3.1 Canonical product

```json
{
  "product_id": "prd_001",
  "canonical_name": "Rechargeable heated eye massager",
  "category": "beauty-wellness",
  "form_factor": "wearable eye mask",
  "power_source": "rechargeable",
  "key_features": ["heat", "compression", "vibration"],
  "problem_solved": "Eye strain and relaxation",
  "aliases": ["heated eye mask", "eye spa massager"],
  "reference_images": [],
  "first_seen_at": "ISO-8601",
  "last_seen_at": "ISO-8601",
  "status": "watch"
}
```

### 3.2 Observation

Every scraped item becomes an immutable observation:

```json
{
  "observation_id": "obs_001",
  "source": "tiktok_video",
  "source_id": "platform-native-id",
  "source_url": "https://...",
  "country": "US",
  "observed_at": "ISO-8601",
  "published_at": "ISO-8601",
  "creator_id": "public-platform-id",
  "metrics": {},
  "text": {},
  "product_id": null,
  "extraction_confidence": 0.0,
  "raw_payload_ref": "storage-key"
}
```

Never overwrite snapshots. Velocity requires a time series.

### 3.3 Required entities

- `product_entities`
- `product_aliases`
- `observations`
- `metric_snapshots`
- `creator_public_metrics`
- `problem_clusters`
- `supplier_offers`
- `advertiser_observations`
- `candidate_decisions`
- `merge_audit_log`
- `test_outcomes`

## 4. Pipeline overview

```text
Collect cheap seeds
    ↓
Normalize raw observations
    ↓
Extract physical product or unmet problem
    ↓
Resolve canonical product identity
    ↓
Accumulate time-series snapshots
    ↓
Validate purchases and advertiser persistence
    ↓
Check Amazon headroom and brand ownership
    ↓
Verify supply, shipping, and margin
    ↓
Apply hard gates
    ↓
Assign four non-compensatory axes
    ↓
Watch / Investigate / Test / Reject
    ↓
Record real ad-test outcome and recalibrate
```

## 5. Stage A — TikTok Shop discovery

Run daily. Prefer new and rising listings rather than bestseller totals.

### Inputs

- Country/market
- Category allowlist
- Listings published in the last 60 days where available
- Current price, units sold, seller, rating, review count, commission, and listing date

### Derived metrics

```text
listing_age_days = max(1, today - listing_date)
sold_per_day = units_sold / listing_age_days
sold_velocity_7d = (units_today - units_7d_ago) / 7
sold_acceleration = sold_velocity_7d / max(sold_velocity_previous_7d, epsilon)
seller_count = distinct sellers mapped to canonical product
```

### Seed rule

Create or update a candidate when:

- Listing age is at most 60 days
- Sales have a positive recent slope
- Product is not brand-owned or prohibited
- Seller count is preferably 1–10

Seller interpretation:

- 1–3: strongest headroom
- 4–10: workable
- 11–24: increasingly competitive
- 25+: late; normally reject

Do not rank by absolute units sold. Rank by acceleration, listing age, and seller headroom.

## 6. Stage B — Meta fresh-advertiser discovery

Run daily by country using ecommerce-shaped queries, product/problem terms, and previously discovered store categories.

### Candidate ad filter

- Active ad
- `Shop Now` or equivalent purchase CTA
- Product-focused creative
- Ecommerce landing page
- Ad age between 10 and 25 days for discovery

Ads under 10 days remain unproven. Ads running 10–25 days are the discovery sweet spot. Ads running 14+ days count toward validation.

### Product extraction

Extract from:

- Ad headline/body
- Landing-page title and metadata
- Creative frames
- Store product page

Canonicalize the result before creating a candidate. Save landing domains for optional Shopify monitoring.

### Advertiser bands

- 0 sustained advertisers: Watch
- 1–2: Investigate; very early
- 3–8: ideal validation range
- 9–20: competitive; requires a differentiated angle
- 25+: normally Reject

Also cluster creative hooks. Eight advertisers using one copied video represents different headroom than eight advertisers using eight mature angles.

## 7. Stage C — TikTok problem-language discovery

Run daily for saved queries and weekly for query expansion.

### Never use as seeds

- `#TikTokMadeMeBuyIt`
- `#AmazonFinds`
- `#FoundItOnAmazon`
- Generic “viral products” queries

These are queried only later to calculate a saturation penalty.

### Query generation

Maintain country-, language-, and niche-specific problem templates:

```text
"how do I stop [problem]"
"why does my [object/body/pet] [problem]"
"can't sleep because [problem]"
"my [room/object] is always [problem]"
"does anyone know how to [desired outcome]"
"I need something that [job to be done]"
```

Combine templates with niche dictionaries such as:

- Pet care
- Small-space organization
- Desk comfort
- Beauty routines
- Parenting
- Car organization
- Travel convenience
- Kitchen cleanup

Use micro-niche hashtags discovered from relevant posts, not global shopping hashtags.

### Video qualification

Collect caption, on-screen text/OCR, transcript when available, hashtags, creator metrics, and the top 20–50 comments.

The extractor must return structured fields:

```json
{
  "has_physical_product": true,
  "canonical_name": "plain descriptive name",
  "category": "fixed-enum-value",
  "form_factor": "...",
  "power_source": "...",
  "key_features": [],
  "problem_solved": "...",
  "search_queries": [],
  "purchase_intent_count": 0,
  "purchase_intent_examples": [],
  "confidence": 0.0
}
```

Discard content with no physical product unless it produces a valid unmet-problem cluster for Reddit-style solution mapping.

### Purchase-intent metric

Count comments such as:

- “Where can I buy this?”
- “Link?”
- “Just ordered”
- “Sold out”
- “Does this actually work?”

```text
purchase_intent_ratio = purchase_intent_comments / sampled_comments
```

Use semantic classification across languages rather than English-only exact string matching.

### Creator independence

For each canonical product, calculate:

```text
independent_creator_count
creator_size_distribution
top_creator_view_share
unique_affiliate_link_count
creative_similarity
new_creators_7d
```

A desirable early pattern is at least three unrelated creators, mixed follower sizes, rising creator count, and no creator generating more than 70% of all views.

## 8. Stage D — Reddit problem mining

Reddit is a problem-discovery engine, not proof that a product will sell.

### Community strategy

Maintain allowlists by niche. Include specialist communities where people describe recurring problems, not only ecommerce communities.

Examples of query concepts:

- “I wish there was”
- “Can’t find a good”
- “How do you deal with”
- “What do you use for”
- “Does anything exist that”
- “The problem with my current”
- “It works but”

### Collection

- Search posts and comments from the last 30 days
- Store score, comment count, publication time, subreddit, text, and URL
- Exclude promotions, affiliate links, brand spam, memes, and one-off personal situations
- Do not collect or expose unnecessary personal data

### Problem clustering

Normalize each relevant discussion into:

```json
{
  "problem_cluster_id": "prob_001",
  "niche": "pet-care",
  "job_to_be_done": "Prevent water spilling around a pet bowl",
  "frequency_30d": 14,
  "unique_authors_30d": 11,
  "engagement_30d": 238,
  "current_solution_complaints": ["slides", "hard to clean"],
  "solution_search_queries": ["non slip spill proof pet bowl mat"],
  "first_seen_at": "ISO-8601",
  "last_seen_at": "ISO-8601"
}
```

### Promotion rule

A Reddit problem cluster becomes a product candidate only when the system finds at least one plausible physical solution on TikTok Shop, TikTok videos, Amazon, or a supplier. Until then, it remains a `problem_opportunity`.

Reddit strength increases when:

- The same problem is described by several unrelated users
- Frequency accelerates over 30 days
- Existing solutions share the same complaint
- Users explicitly request a recommendation or product

## 9. Stage E — Instagram Reels confirmation

Instagram is normally queried only after a canonical candidate exists.

### Search inputs

- Canonical name and aliases
- Problem phrases
- Micro-niche hashtags
- TikTok creators’ public Instagram handles when available

### Metrics

- Reels published in the last 7/30 days
- Independent creator count
- Plays/views where available
- Likes and comments per view
- Creator follower range
- First Instagram appearance
- Cross-platform creative duplication

### Interpretation

- TikTok accelerating, Instagram almost absent: potentially very early
- TikTok accelerating, Instagram beginning to spread through small creators: strong confirmation
- Both platforms heavily saturated: late
- Identical creatives and affiliate links everywhere: coordinated push, not independent adoption

Instagram never rescues a product that fails margin, legal, purchase-signal, or brand-ownership gates.

## 10. Stage F — Product identity resolution

Resolve every extracted item through three layers, cheapest first.

### Layer 1: normalized alias match

- Lowercase
- Remove punctuation and marketing filler
- Singularize
- Normalize synonyms
- Conservative fuzzy matching

### Layer 2: physical attribute signature

```text
category + form_factor + power_source + top_features
```

Require agreement on category and form factor before merging.

### Layer 3: visual match

Use thumbnail perceptual hashes or vision similarity only when Layers 1–2 are ambiguous.

Every merge records:

- Candidate entities
- Matching layer
- Confidence
- Evidence
- Timestamp
- Reversible merge ID

Provide manual Merge and Split controls in the panel.

## 11. Stage G — Amazon demand and headroom

Search Amazon using three to five aliases per canonical product.

Record:

- Relevant result count
- Listing age
- Total reviews
- Reviews added in the last 30 and 60 days
- Price
- Brand
- Seller concentration
- Top-five brand concentration

Primary signal:

```text
review_velocity_30d = reviews_now - reviews_30d_ago
review_acceleration = review_velocity_30d / max(previous_30d_velocity, epsilon)
```

Interpretation:

- Young listing plus high/rising 30-day velocity: strong
- Old listing plus high velocity: established category
- Near-zero 30-day velocity: dying or unvalidated
- One brand controlling the top five: reject
- No Amazon result: ambiguous, not automatically good or bad

## 12. Stage H — Supplier and margin gate

Verify at least one primary and one backup supplier before classification as `Test`.

```text
landed_cost = unit_cost + shipping + duty + defect_allowance
net_profit = 0.70 * selling_price - landed_cost
minimum_price_for_20_net = (landed_cost + 20) / 0.70
```

The 30% deduction represents an initial model:

- Advertising: 20% of selling price
- Processing/platform: 5%
- Returns/refunds/customer service: 5%

Hard minimums:

- At least 3x landed-cost markup
- At least $20 estimated net profit per order
- Positive profit in a 35% advertising-spend stress test preferred
- Backup supplier available

Use higher return allowances for sized, fitted, fragile, or failure-prone products. Include realistic shipping to the customer, not just the supplier sticker price.

## 13. Hard gates

Any failure creates `Reject` with a recorded reason.

| Gate | Pass condition |
|---|---|
| Physical product | Buyable physical object |
| Shippable | Prefer under 2 lb and shoebox-sized; no unresolved hazmat/battery issue |
| Economics | At least 3x landed cost and at least $20 net |
| Purchase signal | Shop velocity, Amazon review velocity, or sustained advertisers |
| Legal/IP | No unresolved trademark, patent, or licensed-character problem |
| Ad policy | Can be advertised without prohibited claims |
| Ownership | No established brand controlling supply and search |
| Trend direction | Not clearly declining |

Do not average gate failures into a score. High views cannot compensate for bad economics or legal risk.

## 14. Survivor axes

Rank survivors on four separate axes.

### Acceleration

- High: more than 2x recent view/sales velocity or sharply rising creator adoption
- Medium: 1.2–2x acceleration
- Low: flat
- Negative: declining

### Independence

- High: at least five unrelated creators with mixed follower sizes
- Medium: three to four unrelated creators
- Low: one to two creators or one creator owns more than 70% of views

### Headroom

- High: 1–8 sustained advertisers, few TikTok Shop sellers, no dominant Amazon brand, low mega-tag volume
- Medium: 9–20 advertisers or moderate marketplace crowding
- Low: 25+ advertisers, heavy mega-tag volume, many sellers, or brand ownership

### Economics

- High: at least $35 net and at least two natural upsells
- Medium: $20–35 net with some bundle path
- Low: barely above $20 with no upsell path

## 15. Classification rules

```text
TEST
  All hard gates pass
  AND all four axes are Medium or High

INVESTIGATE
  All verified hard gates pass
  AND one axis is Low or important evidence is missing

WATCH
  Early acceleration or supplier/problem signal exists
  BUT purchase validation is not yet sufficient

REJECT
  Any hard gate fails
  OR acceleration is Negative
  OR saturation is clearly excessive
```

Keep Watch and Reject records. Do not rediscover and reinvestigate the same dead candidates every week.

## 16. Mega-hashtag saturation check

Only after a candidate exists, query its aliases together with:

- `#TikTokMadeMeBuyIt`
- `#AmazonFinds`
- `#FoundItOnAmazon`
- Other country-specific affiliate-shopping tags

Calculate:

```text
mega_tag_share = candidate_videos_under_mega_tags / all_candidate_videos
```

High volume or a rapidly growing share reduces Headroom. It never increases Acceleration.

## 17. Cost-escalation strategy

Do cheap operations first.

```text
Thousands of raw observations
→ hundreds of extracted problems/products
→ tens of canonical candidates
→ only survivors receive Amazon, Instagram, supplier, vision, and deep comment checks
→ only a few become Test
```

Suggested limits for an initial US pilot:

- TikTok Shop: top 100 young/rising listings per allowed category daily
- Meta: up to 100 fresh ecommerce ads daily across saved queries
- TikTok problem search: 20–30 results per saved query, rotated daily
- Reddit: top 100 recent matching discussions per niche weekly
- Instagram: at most 20–50 recent Reels per surviving candidate
- Amazon: top 20 relevant results per surviving candidate
- Comments: top 20 initially; expand to 50 only for survivors

Track:

```text
cost_per_extracted_candidate
cost_per_investigate_candidate
cost_per_test_candidate
```

If pipeline cost per Test candidate exceeds the cost of a controlled failed ad test, reduce scrape volume or improve early filters.

## 18. Job schedule

### Daily

1. Health-check all enabled adapters
2. Snapshot TikTok Shop candidate listings
3. Sweep fresh Meta advertisers
4. Run a rotating subset of saved TikTok problem searches
5. Refresh TikTok metrics for Watch/Investigate/Test candidates
6. Recalculate velocities and detect state changes
7. Process only newly eligible candidates through the next stage
8. Alert on new `Test`, state downgrade, or scraper failure

### Weekly

1. Expand long-tail TikTok problem queries
2. Mine and cluster Reddit problems
3. Run supplier-side discovery
4. Recheck Instagram for cross-platform propagation
5. Refresh Amazon 30/60-day snapshots
6. Review ambiguous entity merges
7. Review Watch candidates older than seven days
8. Report costs, funnel counts, failures, and evidence gaps

### Monthly

1. Compare Test predictions with real ad-test outcomes
2. Recalibrate thresholds only after enough outcomes exist
3. Remove dead queries and add high-yield niches
4. Audit actor reliability and replace weak adapters

## 19. Main orchestration pseudocode

```python
def daily_run(market: str):
    assert_source_health()

    raw = []
    raw += tiktok_shop.fetch_young_and_rising(market)
    raw += meta_ads.fetch_fresh_ecommerce_ads(market, age_days=(10, 25))
    raw += tiktok_search.fetch_rotating_problem_queries(market)

    observations = normalize_and_store(raw)

    for observation in observations:
        extraction = extract_product_or_problem(observation)

        if extraction.is_problem_only:
            update_problem_cluster(extraction, observation)
            continue

        if not extraction.has_physical_product:
            continue

        product = resolve_canonical_product(extraction, observation)
        attach_observation(product, observation)

    update_time_series_metrics(market)

    for product in candidates_ready_for_cheap_checks():
        update_purchase_intent(product)
        update_creator_independence(product)
        apply_cheap_risk_filters(product)

    for product in candidates_ready_for_validation():
        validate_meta_persistence(product)
        validate_amazon_velocity(product)
        validate_instagram_spread(product)
        validate_suppliers_and_margin(product)
        calculate_mega_tag_saturation(product)

        gates = evaluate_hard_gates(product)
        axes = evaluate_axes(product)
        classification = classify(gates, axes)

        persist_decision(product, gates, axes, classification)

    emit_state_change_alerts()
    record_run_cost_and_source_health()
```

## 20. Panel output

Each product card must show evidence, not just a score:

- Classification and exact failed/unverified gates
- First seen and last updated
- Acceleration, Independence, Headroom, and Economics separately
- TikTok Shop sold/day and seller count
- Independent TikTok/Instagram creator counts
- Purchase-intent ratio and example comments
- Meta advertiser count and longest active duration
- Amazon 30/60-day review velocity and brand concentration
- Supplier landed-cost range and backup count
- Mega-hashtag saturation penalty
- Evidence links with Verified/Estimated/Unavailable labels
- Timeline of status changes
- Merge/Split controls for product identity

The panel should support filters for `New`, `Watch`, `Investigate`, `Test`, `Reject`, market, niche, evidence freshness, and failed gate.

## 21. Cold-start expectation

Velocity requires at least two snapshots; acceleration normally requires four. The first two to three weeks will produce incomplete evidence and many Watch candidates. This is expected.

Do not fabricate historical velocity from lifetime totals. If a metric is unavailable, mark it unavailable.

## 22. Learning loop

Every product promoted to Test must record the actual experiment:

```json
{
  "product_id": "prd_001",
  "classified_at": "ISO-8601",
  "axes": {
    "acceleration": "high",
    "independence": "medium",
    "headroom": "high",
    "economics": "medium"
  },
  "experiment": {
    "ad_spend": 300,
    "cpm": 0,
    "ctr": 0,
    "cpa": 0,
    "roas": 0,
    "verdict": "pending",
    "notes": ""
  }
}
```

After 15–20 completed tests, compare each axis and source signal against results. Calibrate thresholds from real outcomes rather than intuition. Keep the four axes visible even if an internal ranking model is introduced later.

## 23. Initial implementation order

1. Observation storage and immutable time-series snapshots
2. Canonical product entity resolution with merge audit
3. TikTok Shop adapter and sold/seller velocity
4. Meta Ads adapter and fresh/sustained advertiser logic
5. TikTok long-tail search, product extraction, comment intent, and creator independence
6. Hard gates and four-axis classifier
7. Amazon 30/60-day velocity and brand concentration
8. Supplier landed-cost and backup-supplier gate
9. Reddit problem clustering and solution mapping
10. Instagram candidate confirmation
11. Panel evidence cards and state history
12. Outcome logging and calibration dashboard

This order builds the highest-value purchase and advertiser signals first while postponing expensive, noisy enrichment until the candidate funnel is working.

