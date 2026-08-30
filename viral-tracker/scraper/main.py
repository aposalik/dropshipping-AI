"""
Viral Product Tracker — main orchestrator
Sources: CJ hot + Amazon M&S + TikTok signal + AliExpress + Google Trends
Run: python scraper/main.py
Output: docs/products.json
"""

import json
import time
import logging
from datetime import datetime, timezone
from pathlib import Path

from cj import get_access_token, get_cj_products_as_base, search_product
from trends import discover_trending_keywords, enrich_with_trend_score
from tiktok import get_tiktok_signal_keywords
from aliexpress import get_aliexpress_bestsellers, get_ae_products_as_base
from amazon import get_all_movers

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger(__name__)

OUTPUT_PATH = Path(__file__).parent.parent / "docs" / "products.json"
TOP_N = 25


def normalize_cj_result(result: dict, source: str) -> dict | None:
    raw_price = str(result.get("sellPrice") or "0")
    sell_price = float(raw_price.split("--")[0].strip() or 0)
    if sell_price <= 0:
        return None
    name = result.get("productNameEn") or result.get("productName", "")
    if not name or len(name) < 4:
        return None
    return {
        "name": name,
        "category": result.get("categoryName", "General"),
        "rank_change_pct": 0,
        "asin": "",
        "url": "",
        "source": source,
        "cj_price": sell_price,
        "cj_shipping_days": result.get("shippingTime", "7-15"),
        "cj_product_id": result.get("pid", ""),
        "cj_image_url": result.get("productImage", ""),
    }


def lookup_keywords_on_cj(keywords: list[str], token: str, source: str, limit: int = 15) -> list[dict]:
    products = []
    for kw in keywords[:limit]:
        try:
            result = search_product(kw, token)
            if result:
                p = normalize_cj_result(result, source)
                if p:
                    products.append(p)
        except Exception as e:
            logger.warning(f"CJ lookup failed for '{kw}': {e}")
        time.sleep(0.4)
    logger.info(f"{source}: {len(products)} products found on CJ")
    return products


def score_product(p: dict) -> float:
    """
    Composite virality score (0-100).

    Breakdown:
      trend_velocity    0-50 pts  — primary signal: Google Trends score normalized
      margin_score      0-25 pts  — price in the dropship sweet spot with good margins
      rank_momentum     0-15 pts  — Amazon rank change velocity (if available)
      image_bonus          5 pts  — has a product image

    Multi-source multiplier applied AFTER base score:
      3+ sources → ×1.5  (product confirmed by multiple independent data signals)
      2  sources → ×1.25
      1  source  → ×1.0

    Why this beats the old scoring:
      - Old: price range was 43% of max score, trend was 0% when rate limited
      - New: trend is 50% of max, price is 25%, multi-source is a multiplier not a flat bonus
    """
    # 1. Trend velocity (50 pts max)
    raw_trend = p.get("trend_score", 0)
    trend_pts = (min(raw_trend, 100) / 100) * 50

    # 2. Margin/price attractiveness (25 pts max)
    price = p.get("cj_price") or 0
    if 8 <= price <= 25:
        margin_pts = 25   # sweet spot: good margin, affordable to the buyer
    elif 5 <= price <= 40:
        margin_pts = 18
    elif price < 5:
        margin_pts = 8    # too cheap: thin margins, usually poor quality signal
    else:
        margin_pts = 5    # >$40: harder to sell impulsively

    # 3. Amazon rank change momentum (15 pts max)
    rank_change = p.get("rank_change_pct", 0)
    rank_pts = min(15, rank_change / 100) if rank_change > 0 else 0

    # 4. Image bonus (5 pts)
    image_pts = 5 if p.get("cj_image_url") else 0

    base = trend_pts + margin_pts + rank_pts + image_pts

    # 5. Multi-source multiplier
    source_count = p.get("source_count", 1)
    if source_count >= 3:
        multiplier = 1.5
    elif source_count == 2:
        multiplier = 1.25
    else:
        multiplier = 1.0

    return round(min(100, base * multiplier), 1)


def estimate_margin(cj_price: float | None) -> str:
    if not cj_price or cj_price <= 0:
        return "N/A"
    retail_low = cj_price * 2.5
    retail_high = cj_price * 3.0
    costs_low = cj_price + retail_low * 0.28
    costs_high = cj_price + retail_high * 0.28
    margin_low = max(0, (retail_low - costs_low) / retail_low * 100)
    margin_high = max(0, (retail_high - costs_high) / retail_high * 100)
    return f"{int(margin_low)}-{int(margin_high)}%"


def merge_products(all_products: list[dict]) -> list[dict]:
    """
    Deduplicate by CJ product ID and track how many sources confirmed each product.
    Products found in multiple sources get a source_count > 1 which boosts their score.
    """
    # Group by name (normalized) to detect cross-source matches
    name_map: dict[str, dict] = {}
    id_map: dict[str, dict] = {}

    for p in all_products:
        pid = p.get("cj_product_id", "")
        name_key = p["name"].lower()[:60]

        # Check if we've seen this product ID or a very similar name
        existing = id_map.get(pid) if pid else name_map.get(name_key)

        if existing:
            # Increment source count — this product confirmed by multiple sources
            existing["source_count"] = existing.get("source_count", 1) + 1
            # Carry over rank data from Amazon source if it has it
            if p.get("rank_change_pct", 0) > existing.get("rank_change_pct", 0):
                existing["rank_change_pct"] = p["rank_change_pct"]
        else:
            p["source_count"] = 1
            if pid:
                id_map[pid] = p
            name_map[name_key] = p

    unique = list({id(p): p for p in {**id_map, **name_map}.values()}.values())
    multi = sum(1 for p in unique if p.get("source_count", 1) > 1)
    logger.info(f"Merged: {len(unique)} unique products ({multi} confirmed by 2+ sources)")
    return unique


def run():
    logger.info("=== Viral Product Tracker starting ===")

    token = get_access_token()
    if not token:
        logger.error("No CJ token — cannot fetch products. Set CJ_API_KEY.")
        raise SystemExit(1)

    all_products: list[dict] = []

    # --- Source 1: CJ hot products ---
    logger.info("--- Source 1: CJ Hot Products ---")
    cj_products = get_cj_products_as_base(token)
    all_products.extend(cj_products)

    # --- Source 2: Amazon Movers & Shakers ---
    logger.info("--- Source 2: Amazon Movers & Shakers ---")
    amazon_products = get_all_movers()
    # Convert Amazon products to CJ-enriched format
    amazon_names = [p["name"] for p in amazon_products]
    amazon_on_cj = lookup_keywords_on_cj(amazon_names, token, source="amazon_movers", limit=20)
    # Carry rank_change_pct from Amazon data to CJ results
    amazon_rank_map = {p["name"].lower()[:40]: p.get("rank_change_pct", 0) for p in amazon_products}
    for p in amazon_on_cj:
        name_key = p["name"].lower()[:40]
        for ak, rank in amazon_rank_map.items():
            if ak[:20] in name_key or name_key[:20] in ak:
                p["rank_change_pct"] = rank
                break
    all_products.extend(amazon_on_cj)

    # --- Source 3: Google Trends discovery ---
    logger.info("--- Source 3: Google Trends Discovery ---")
    trend_keywords = discover_trending_keywords()
    all_products.extend(lookup_keywords_on_cj(trend_keywords, token, source="google_trends"))

    # --- Source 4: TikTok signal ---
    logger.info("--- Source 4: TikTok Signal ---")
    tiktok_keywords = get_tiktok_signal_keywords()
    all_products.extend(lookup_keywords_on_cj(tiktok_keywords, token, source="tiktok_signal", limit=20))

    # --- Source 5: AliExpress Bestsellers (real API) ---
    logger.info("--- Source 5: AliExpress Bestsellers ---")
    ae_direct = get_ae_products_as_base()
    if ae_direct:
        # Real AliExpress API data — add directly, no CJ lookup needed
        all_products.extend(ae_direct)
        logger.info(f"AliExpress direct: {len(ae_direct)} products added")
    else:
        # Fallback: use curated names as CJ search queries
        ae_names = get_aliexpress_bestsellers()
        all_products.extend(lookup_keywords_on_cj(ae_names, token, source="aliexpress", limit=20))

    # Merge + track source counts (multi-source confirmation multiplier)
    products = merge_products(all_products)

    # Filter junk
    products = [p for p in products if p.get("name") and len(p["name"]) > 3]

    # Enrich with Google Trends scores (cap at 50 to avoid rate limits)
    logger.info("Enriching with Google Trends scores...")
    products = enrich_with_trend_score(products[:50])

    # Score and rank with new algorithm
    for p in products:
        p["virality_score"] = score_product(p)
        p["estimated_margin"] = estimate_margin(p.get("cj_price"))

    products.sort(key=lambda x: x["virality_score"], reverse=True)
    top = products[:TOP_N]

    # Write output
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    source_counts = {}
    for p in products:
        src = p.get("source", "unknown")
        source_counts[src] = source_counts.get(src, 0) + 1

    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_scanned": len(products),
        "multi_source_confirmed": sum(1 for p in products if p.get("source_count", 1) > 1),
        "sources": source_counts,
        "products": top,
    }

    OUTPUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    logger.info(f"Wrote top {len(top)} products to {OUTPUT_PATH}")
    logger.info(f"Sources breakdown: {source_counts}")
    multi = payload["multi_source_confirmed"]
    logger.info(f"Multi-source confirmed: {multi} products")
    logger.info("=== Done ===")


if __name__ == "__main__":
    run()
