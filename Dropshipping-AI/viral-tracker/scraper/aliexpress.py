"""
AliExpress bestselling product discovery.
Uses AliExpress Open Platform API (Drop Shipping category).
AppKey: 542700 | Endpoint: api-sg.aliexpress.com
"""
import os
import hashlib
import time
import logging
import requests
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger(__name__)

AE_API_URL = "https://api-sg.aliexpress.com/rest"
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
    AliExpress Open Platform HMAC-SHA256 signing.
    Algorithm: SHA256( secret + sorted(key+value pairs) + secret )
    """
    sign_str = secret
    for key in sorted(params.keys()):
        sign_str += key + str(params[key])
    sign_str += secret
    return hashlib.sha256(sign_str.encode("utf-8")).hexdigest().upper()


def _ae_call(method: str, extra: dict) -> dict:
    """Make a signed request to the AliExpress Open Platform API."""
    params = {
        "method": method,
        "app_key": APP_KEY,
        "timestamp": str(int(time.time() * 1000)),
        "sign_method": "sha256",
        **extra,
    }
    params["sign"] = _sign(APP_SECRET, params)
    resp = requests.post(AE_API_URL, data=params, timeout=20)
    resp.raise_for_status()
    return resp.json()


def get_ae_hot_products() -> list[dict]:
    """
    Fetch AliExpress hot/bestselling products via the affiliate API.
    Returns normalized product dicts with name, price, image, URL.
    """
    if not APP_SECRET:
        logger.warning("AE_APP_SECRET not set — skipping AliExpress API")
        return []

    try:
        data = _ae_call("aliexpress.affiliate.hotproduct.query", {
            "target_currency": "USD",
            "target_language": "EN",
            "page_no": 1,
            "page_size": 40,
        })

        # Navigate the response structure
        resp = data.get("aliexpress_affiliate_hotproduct_query_response", {})
        result = resp.get("resp_result", {})

        if result.get("resp_code") != 200:
            logger.warning(f"AliExpress API error: {result.get('resp_msg')}")
            return []

        products_data = result.get("result", {}).get("products", {}).get("product", [])
        if not products_data:
            logger.warning("AliExpress API returned 0 products")
            return []

        products = []
        for item in products_data:
            name = item.get("product_title", "")
            if not name or len(name) < 4:
                continue
            price_str = item.get("target_sale_price") or item.get("sale_price") or "0"
            try:
                price = float(str(price_str).replace("USD", "").strip())
            except ValueError:
                price = 0.0

            products.append({
                "name": name,
                "category": item.get("first_level_category_name", "General"),
                "rank_change_pct": 0,
                "asin": "",
                "url": item.get("product_detail_url", ""),
                "source": "aliexpress",
                "cj_price": price,
                "cj_shipping_days": "7-15",
                "cj_product_id": str(item.get("product_id", "")),
                "cj_image_url": item.get("product_main_image_url", ""),
                "ae_orders": item.get("lastest_volume", 0),
                "commission_rate": item.get("commission_rate", ""),
            })

        logger.info(f"AliExpress API: {len(products)} hot products fetched")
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
