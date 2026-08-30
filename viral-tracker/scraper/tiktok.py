"""
TikTok viral product signal.
Primary: Google Trends Shopping category (froogle) — detects search spikes from TikTok content
Fallback: Curated list of known TikTok-viral product categories (updated regularly)
"""
import time
import logging

logger = logging.getLogger(__name__)

# Known TikTok-viral product keywords — these reliably surface on #TikTokMadeMeBuyIt
# Updated based on TikTok trending data mid-2026
TIKTOK_FALLBACK_KEYWORDS = [
    "ice face roller",
    "cloud slides sandals",
    "LED mirror makeup",
    "snail mucin serum",
    "hair glaze treatment",
    "claw clip hair",
    "sous vide cooker",
    "air fryer accessories",
    "electric whisk frother",
    "mesh laundry bag",
    "sticky notes aesthetic",
    "cat window perch",
    "dog hoodie matching",
    "press on nails kit",
    "gua sha stone",
    "pimple patch hydrocolloid",
    "phone screen projector",
    "cable management box desk",
    "shower shelf corner caddy",
    "earring organizer display",
    "silicone face brush cleaner",
    "neck fan wearable",
    "compact mirror purse",
    "mini waffle maker",
    "plant propagation station",
    "book page holder",
    "car aroma diffuser vent",
    "reusable makeup remover pads",
    "toe separator foot care",
    "back scratcher long",
]

TIKTOK_SEEDS = [
    "tiktok made me buy it",
    "viral gadget 2026",
    "aesthetic room decor",
    "satisfying product",
    "cool kitchen tool",
]


def _try_pytrends_signal() -> list[str]:
    """Try to get TikTok signal keywords via Google Trends Shopping."""
    try:
        from pytrends.request import TrendReq
        pytrends = TrendReq(hl="en-US", tz=360, timeout=(10, 25), retries=2, backoff_factor=0.5)
        keywords: list[str] = []

        chunks = [TIKTOK_SEEDS[i:i+5] for i in range(0, len(TIKTOK_SEEDS), 5)]
        for chunk in chunks:
            try:
                pytrends.build_payload(chunk, timeframe="now 7-d", geo="US", gprop="froogle")
                related = pytrends.related_queries()

                for kw in chunk:
                    if kw not in related:
                        continue
                    rising = related[kw].get("rising")
                    if rising is not None and not rising.empty:
                        keywords.extend(rising["query"].head(8).tolist())

                time.sleep(3)
            except Exception as e:
                logger.warning(f"TikTok pytrends chunk failed: {e}")
                time.sleep(5)

        seen = set()
        unique = [k for k in keywords if not (k.lower() in seen or seen.add(k.lower()))]
        return unique

    except ImportError:
        logger.warning("pytrends not installed")
        return []
    except Exception as e:
        logger.warning(f"TikTok signal via pytrends failed: {e}")
        return []


def get_tiktok_signal_keywords() -> list[str]:
    """
    Returns trending product keywords with TikTok virality signal.
    Combines live Google Trends data with curated fallback list.
    """
    live_keywords = _try_pytrends_signal()

    if live_keywords:
        logger.info(f"TikTok signal (live): {len(live_keywords)} keywords")
        # Merge live with curated — live gets priority (dedup by lowercase)
        seen = set(k.lower() for k in live_keywords)
        combined = live_keywords + [k for k in TIKTOK_FALLBACK_KEYWORDS if k.lower() not in seen]
        return combined[:40]
    else:
        logger.info(f"TikTok signal (curated fallback): {len(TIKTOK_FALLBACK_KEYWORDS)} keywords")
        return TIKTOK_FALLBACK_KEYWORDS
