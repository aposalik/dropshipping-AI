"""
Google Trends product discovery and trend scoring.
Primary: pytrends with retry/backoff
Fallback: Curated rising e-commerce keywords when rate limited
"""
import time
import logging

logger = logging.getLogger(__name__)

ECOMMERCE_CATEGORIES = [
    "home decor",
    "kitchen gadgets",
    "fitness equipment",
    "pet supplies",
    "phone accessories",
    "beauty tools",
    "car accessories",
    "outdoor gear",
    "baby products",
    "office supplies",
]

# Curated fallback: proven rising product searches in the US (mid-2026)
TRENDING_FALLBACK = [
    "LED strip lights",
    "ice roller",
    "massage gun",
    "posture corrector",
    "air purifier desk",
    "ring light stand",
    "resistance bands",
    "mini projector",
    "electric lint roller",
    "portable blender",
    "shower filter",
    "dog water bottle",
    "cat interactive toy",
    "cable organizer",
    "laptop stand adjustable",
    "foam roller",
    "compression socks",
    "neck massager",
    "beard trimmer",
    "nail drill electric",
    "under desk treadmill",
    "cold plunge portable",
    "red light therapy wand",
    "scalp massager",
    "tongue scraper",
    "car trash can",
    "pop it fidget toy",
    "reusable straw set",
    "wax melt warmer",
    "toilet night light",
]


def discover_trending_keywords() -> list[str]:
    """
    Discovers trending product keywords in the US.
    Tries Google Trends via pytrends first; falls back to curated list.
    """
    keywords: list[str] = []

    try:
        from pytrends.request import TrendReq

        pytrends = TrendReq(hl="en-US", tz=360, timeout=(10, 25), retries=2, backoff_factor=0.5)

        # Daily trending searches
        try:
            trending_df = pytrends.trending_searches(pn="united_states")
            raw = trending_df[0].tolist()
            skip_words = {"dies", "dead", "killed", "arrested", "shooting", "crash", "vs", "election", "fire", "war"}
            for term in raw:
                words = term.lower().split()
                if len(words) > 5:
                    continue
                if any(w in skip_words for w in words):
                    continue
                keywords.append(term)
            logger.info(f"Google Trends daily: {len(keywords)} trending terms")
            time.sleep(2)
        except Exception as e:
            logger.warning(f"Trending search discovery failed: {e}")

        # Rising queries from ecommerce seeds
        try:
            pytrends2 = TrendReq(hl="en-US", tz=360, timeout=(10, 25), retries=2, backoff_factor=0.5)
            seeds = ECOMMERCE_CATEGORIES[:5]
            pytrends2.build_payload(seeds, timeframe="now 7-d", geo="US")
            related = pytrends2.related_queries()
            for kw in seeds:
                if kw in related:
                    rising = related[kw].get("rising")
                    if rising is not None and not rising.empty:
                        keywords.extend(rising["query"].head(5).tolist())
            time.sleep(1.5)
        except Exception as e:
            logger.warning(f"Rising query discovery failed: {e}")

    except ImportError:
        logger.warning("pytrends not installed")
    except Exception as e:
        logger.warning(f"Google Trends init failed: {e}")

    if len(keywords) < 5:
        logger.info("Google Trends returned few results — using curated fallback")
        keywords.extend(TRENDING_FALLBACK)

    seen = set()
    unique = [k for k in keywords if not (k.lower() in seen or seen.add(k.lower()))]
    return unique[:30]


def enrich_with_trend_score(products: list[dict]) -> list[dict]:
    """
    Look up each product's Google Trends score and attach it as 'trend_score'.
    Processes in batches of 5; skips gracefully on rate limit.
    """
    if not products:
        return products

    try:
        from pytrends.request import TrendReq
    except ImportError:
        logger.warning("pytrends not installed — trend scores will be 0")
        for p in products:
            p.setdefault("trend_score", 0)
        return products

    pytrends = TrendReq(hl="en-US", tz=360, timeout=(10, 25), retries=2, backoff_factor=0.5)
    names = [p["name"][:100] for p in products]
    chunks = [names[i:i+5] for i in range(0, len(names), 5)]
    score_map: dict[str, int] = {}
    rate_limit_hits = 0

    for chunk in chunks:
        if rate_limit_hits >= 2:
            logger.warning("Too many rate limit hits — stopping trend enrichment early")
            break
        try:
            pytrends.build_payload(chunk, timeframe="now 7-d", geo="US")
            data = pytrends.interest_over_time()
            if not data.empty:
                for kw in chunk:
                    if kw in data.columns:
                        score_map[kw] = int(data[kw].mean())
            time.sleep(2)
        except Exception as e:
            logger.warning(f"Trend enrichment failed for chunk: {e}")
            rate_limit_hits += 1
            time.sleep(8)

    for p in products:
        p["trend_score"] = score_map.get(p["name"][:100], 0)

    scored = sum(1 for p in products if p["trend_score"] > 0)
    logger.info(f"Trend scores: {scored}/{len(products)} products scored")
    return products
