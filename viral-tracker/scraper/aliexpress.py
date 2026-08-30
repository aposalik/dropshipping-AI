"""
AliExpress product discovery.
Uses AliExpress Open Platform API (Drop Shipping category, AppKey 542700).

Signing: HMAC-SHA256(secret, "".join(key+val for k,v in sorted(params.items())))
Endpoint: https://api-sg.aliexpress.com/sync

Note: aliexpress.ds.recommend.feed.get returns 0 products unless you pre-configure
a custom product feed in the AliExpress Seller Center. It is not a public trending
product endpoint. Use the curated fallback for product discovery.
"""
import hmac
import hashlib
import os
import time
import logging
import requests
import urllib3
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)

AE_API_URL = "https://api-sg.aliexpress.com/sync"
APP_KEY = os.environ.get("AE_APP_KEY", "542700")
APP_SECRET = os.environ.get("AE_APP_SECRET", "")

# Curated fallback — used only if API is in test mode or fails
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


def _sign(secret: str, params: dict) -> str:
    """
    Correct AliExpress IOP signing: HMAC-SHA256(secret, sorted_key_value_pairs).
    All request params (including method, format, simplify) are included, sorted alphabetically.
    No method prefix. No secret wrapping.
    """
    sign_str = "".join(k + str(params[k]) for k in sorted(params))
    return hmac.new(secret.encode("utf-8"), sign_str.encode("utf-8"), hashlib.sha256).hexdigest().upper()


def _ae_call(method: str, extra: dict) -> dict:
    """Make a signed request to the AliExpress Open Platform API."""
    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
    params = {
        "method": method,
        "app_key": APP_KEY,
        "timestamp": str(int(time.time() * 1000)),
        "sign_method": "sha256",
        "format": "json",
        "simplify": "false",
        **extra,
    }
    params["sign"] = _sign(APP_SECRET, params)
    resp = requests.post(AE_API_URL, data=params, timeout=20, verify=False)
    resp.raise_for_status()
    return resp.json()


def get_ae_hot_products() -> list[dict]:
    """
    Attempt to fetch AliExpress trending products via DS recommend feed.

    The DS recommend.feed.get endpoint requires a custom feed pre-configured in
    AliExpress Seller Center → Drop Shipping → Product Feeds. Without a named feed,
    it returns 0 results even with a valid signature. This is expected behavior.

    We fall through to the curated fallback when the API returns 0.
    """
    if not APP_SECRET:
        logger.warning("AE_APP_SECRET not set — skipping AliExpress API")
        return []

    try:
        data = _ae_call("aliexpress.ds.recommend.feed.get", {
            "feed_name": "hotSelling",
            "product_count": "20",
            "country": "US",
        })

        inner = data.get("aliexpress_ds_recommend_feed_get_response", {})
        rsp_code = inner.get("rsp_code")
        if rsp_code != 200:
            logger.warning(f"AliExpress DS feed error: {inner}")
            return []

        items = inner.get("result", {}).get("products", {})
        if not items or not isinstance(items, dict):
            logger.info("AliExpress DS feed: 0 products (no custom feed configured in Seller Center)")
            return []

        product_list = items.get("product", [])
        if not product_list:
            return []

        products = []
        for item in product_list:
            name = item.get("product_title", "")
            if not name or len(name) < 4:
                continue
            try:
                price = float(str(item.get("target_sale_price", 0)).replace("USD", "").strip() or 0)
            except ValueError:
                price = 0.0
            products.append({
                "name": name,
                "category": item.get("first_level_category_name", "General"),
                "rank_change_pct": 0,
                "url": item.get("product_detail_url", ""),
                "source": "aliexpress",
                "cj_price": price,
                "cj_shipping_days": "7-15",
                "cj_product_id": str(item.get("product_id", "")),
                "cj_image_url": item.get("product_main_image_url", ""),
            })

        logger.info(f"AliExpress API: {len(products)} products from feed")
        return products

    except Exception as e:
        logger.warning(f"AliExpress API call failed: {e}")
        return []


def get_aliexpress_bestsellers() -> list[str]:
    """
    Returns a list of product names from AliExpress hot products.
    Primary: Real API data. Fallback: curated list.
    """
    live_products = get_ae_hot_products()

    if live_products:
        names = [p["name"] for p in live_products]
        logger.info(f"AliExpress: {len(names)} product names from live API")
        return names

    logger.info("AliExpress API returned nothing — using curated fallback")
    return CURATED_BESTSELLERS


def get_ae_products_as_base() -> list[dict]:
    """
    Returns full product dicts (not just names) from AliExpress API.
    Used in main.py to add AliExpress products directly without CJ lookup.
    """
    return get_ae_hot_products()
