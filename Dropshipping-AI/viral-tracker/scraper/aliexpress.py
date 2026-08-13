"""
AliExpress bestselling product discovery.
Primary: AliExpress internal JSON search API (no key required)
Fallback: Curated static list of known AliExpress trending categories
"""
import time
import logging
import requests

logger = logging.getLogger(__name__)

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.aliexpress.com/",
    "Origin": "https://www.aliexpress.com",
}

# High-volume search queries proven to surface bestsellers on AliExpress
BESTSELLER_QUERIES = [
    "led strip lights",
    "posture corrector",
    "car phone holder",
    "massage gun",
    "ice roller face",
    "kitchen organizer",
    "pet water fountain",
    "resistance bands",
    "air purifier mini",
    "sleep mask",
]

# Static fallback: real AliExpress top sellers (used when API is blocked)
CURATED_BESTSELLERS = [
    "LED strip lights room decoration",
    "posture corrector back brace",
    "magnetic phone car mount",
    "mini massage gun deep tissue",
    "facial ice roller skincare",
    "pull out cabinet organizer",
    "automatic pet water fountain",
    "fabric resistance bands set",
    "portable mini air purifier",
    "silk sleep eye mask",
    "electric milk frother",
    "silicone food storage bags",
    "bamboo cutting board set",
    "wireless charging pad fast",
    "compression knee sleeve",
    "stainless steel water bottle",
    "LED nail lamp gel curing",
    "portable blender mini",
    "back stretcher lumbar",
    "car seat gap filler",
    "dog puzzle feeder toy",
    "cat self groomer brush wall",
    "eyelash curler heated",
    "reusable produce bags mesh",
    "desk cable management box",
    "ring light phone stand",
    "shower head filter",
    "plant mister spray bottle",
    "silicone baking mat",
    "foam roller muscle recovery",
]


def get_aliexpress_bestsellers() -> list[str]:
    """
    Returns a list of product names from AliExpress trending searches.
    Tries the internal JSON API first; falls back to curated list if blocked.
    """
    product_names: list[str] = []

    for query in BESTSELLER_QUERIES[:6]:
        try:
            resp = requests.get(
                "https://www.aliexpress.com/glosearch/api/product",
                params={
                    "keywords": query,
                    "localCountry": "US",
                    "language": "en_US",
                    "pageSize": 20,
                    "page": 1,
                    "sortBy": "total_tranpro_desc",
                },
                headers=HEADERS,
                timeout=12,
            )

            if resp.status_code == 200:
                try:
                    data = resp.json()
                    items = (
                        data.get("refactorData", {})
                        .get("mods", {})
                        .get("itemList", {})
                        .get("content", [])
                    )
                    for item in items[:4]:
                        title = item.get("title", {}).get("displayTitle", "")
                        if title and 5 < len(title) < 120:
                            product_names.append(title)
                except Exception:
                    pass

            time.sleep(1.5)

        except Exception as e:
            logger.warning(f"AliExpress API failed for '{query}': {e}")
            time.sleep(2)

    if len(product_names) < 5:
        logger.info("AliExpress API returned few results — using curated list")
        product_names.extend(CURATED_BESTSELLERS)

    unique = list(dict.fromkeys(product_names))
    logger.info(f"AliExpress: {len(unique)} product names available")
    return unique
