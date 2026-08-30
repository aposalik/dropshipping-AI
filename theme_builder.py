"""
Shopify AI Theme Builder
Standalone Python script — modifies a base Shopify theme ZIP using AI
then uploads it to your Shopify store as a draft theme.

Usage:
  python theme_builder.py --theme dawn.zip --niche "Pet Products" --store pawsymarket-store.myshopify.com --token shpat_xxx --key AIza...

Requirements:
  pip install requests
"""

import argparse
import base64
import json
import os
import time
import zipfile
from io import BytesIO
from pathlib import Path

import requests

VALID_PREFIXES = ('assets/', 'config/', 'layout/', 'locales/', 'sections/', 'snippets/', 'templates/')
TEXT_EXTS = {'.liquid', '.json', '.js', '.css', '.html', '.txt', '.yml', '.yaml', '.svg', '.scss', '.map'}
BATCH_SIZE = 3
BATCH_DELAY = 0.45  # seconds between batches


# ── AI ──────────────────────────────────────────────────────────────────────

def call_gemini(api_key: str, niche: str, description: str, color_keys: list[str]) -> dict:
    color_hint = f"\nExisting color keys: {', '.join(color_keys[:15])}" if color_keys else ""
    prompt = f"""You are an expert Shopify store designer.
Design a complete brand identity for a "{niche}" dropshipping store.
{f'Store description: {description}' if description else ''}{color_hint}

Return ONLY valid JSON (no markdown):
{{
  "storeName": "short catchy brand name",
  "tagline": "punchy tagline under 8 words",
  "heroHeadline": "compelling homepage headline",
  "heroSubtext": "1-2 sentence hero subtext",
  "aboutText": "2-3 sentence brand story",
  "cta": "CTA button text",
  "colors": {{
    "primary": "#hexcolor",
    "secondary": "#hexcolor",
    "accent": "#hexcolor",
    "text": "#hexcolor",
    "background": "#hexcolor",
    "buttonText": "#hexcolor"
  }},
  "font": "Google Font name",
  "productDescriptionStyle": "example product description sentence"
}}
Colors must look great together and fit the {niche} niche perfectly."""

    res = requests.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}",
        json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 1.0, "maxOutputTokens": 1024}},
        timeout=30,
    )
    data = res.json()
    if "error" in data:
        raise RuntimeError(f"Gemini error: {data['error']['message']}")
    text = data["candidates"][0]["content"]["parts"][0]["text"]
    text = text.replace("```json", "").replace("```", "").strip()
    return json.loads(text)


# ── Theme modification ───────────────────────────────────────────────────────

def adjust_brightness(hex_color: str, amount: int) -> str:
    hex_color = hex_color.lstrip("#")
    r, g, b = int(hex_color[0:2], 16), int(hex_color[2:4], 16), int(hex_color[4:6], 16)
    r = max(0, min(255, r + amount))
    g = max(0, min(255, g + amount))
    b = max(0, min(255, b + amount))
    return f"#{r:02x}{g:02x}{b:02x}"


def apply_colors(settings_json: str, colors: dict) -> str:
    try:
        s = json.loads(settings_json)
        target = s.get("current", s)
        mapping = {
            "colors_accent_1": colors["primary"],
            "colors_accent_2": colors["secondary"],
            "colors_accent_3": colors["accent"],
            "colors_background_1": colors["background"],
            "colors_background_2": adjust_brightness(colors["background"], -10),
            "colors_text": colors["text"],
            "colors_solid_button_labels": colors["buttonText"],
            "colors_outline_button_labels": colors["primary"],
            "colors_button": colors["primary"],
            "colors_button_text": colors["buttonText"],
        }
        for key, value in mapping.items():
            if key in target:
                target[key] = value
        return json.dumps(s, indent=2)
    except Exception:
        return settings_json


def detect_root_prefix(names: list[str]) -> str:
    for name in names:
        if any(name.startswith(p) for p in VALID_PREFIXES):
            return ""
    folders = {n.split("/")[0] for n in names if "/" in n}
    return (list(folders)[0] + "/") if len(folders) == 1 else ""


def process_zip(zip_path: str, ai: dict) -> dict[str, bytes]:
    """Returns {shopify_key: content_bytes} for all valid theme files."""
    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        prefix = detect_root_prefix(names)

        # Find settings_data.json
        settings_key = next((n for n in names if n.endswith("config/settings_data.json")), None)
        settings_content = None
        if settings_key:
            settings_content = zf.read(settings_key).decode("utf-8")
            settings_content = apply_colors(settings_content, ai["colors"])

        files: dict[str, bytes] = {}
        for name in names:
            if name.endswith("/"):
                continue
            shopify_key = name[len(prefix):] if prefix else name
            if not shopify_key or not any(shopify_key.startswith(p) for p in VALID_PREFIXES):
                continue

            if shopify_key == "config/settings_data.json" and settings_content:
                files[shopify_key] = settings_content.encode("utf-8")
            else:
                files[shopify_key] = zf.read(name)

    return files


# ── Shopify API ──────────────────────────────────────────────────────────────

def shopify_headers(token: str) -> dict:
    return {"X-Shopify-Access-Token": token, "Content-Type": "application/json"}


def create_shopify_theme(shop: str, token: str, name: str) -> int:
    res = requests.post(
        f"https://{shop}/admin/api/2024-01/themes.json",
        headers=shopify_headers(token),
        json={"theme": {"name": name, "role": "unpublished"}},
        timeout=20,
    )
    if not res.ok:
        raise RuntimeError(f"Theme creation failed: {res.text[:300]}")
    return res.json()["theme"]["id"]


def upload_asset(shop: str, token: str, theme_id: int, key: str, content: bytes) -> bool:
    ext = Path(key).suffix.lower()
    is_text = ext in TEXT_EXTS
    body = (
        {"asset": {"key": key, "value": content.decode("utf-8")}}
        if is_text
        else {"asset": {"key": key, "attachment": base64.b64encode(content).decode()}}
    )
    res = requests.put(
        f"https://{shop}/admin/api/2024-01/themes/{theme_id}/assets.json",
        headers=shopify_headers(token),
        json=body,
        timeout=15,
    )
    if not res.ok:
        print(f"  WARN [{key}]: {res.text[:120]}")
    return res.ok


def upload_all(shop: str, token: str, theme_id: int, files: dict[str, bytes]) -> int:
    items = list(files.items())
    ok = 0
    for i in range(0, len(items), BATCH_SIZE):
        batch = items[i:i + BATCH_SIZE]
        for key, content in batch:
            if upload_asset(shop, token, theme_id, key, content):
                ok += 1
        done = min(i + BATCH_SIZE, len(items))
        print(f"  Uploaded {done}/{len(items)} files...", end="\r")
        if done < len(items):
            time.sleep(BATCH_DELAY)
    print()
    return ok


# ── Main ─────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Shopify AI Theme Builder")
    parser.add_argument("--theme", required=True, help="Path to base theme .zip")
    parser.add_argument("--niche", required=True, help="Store niche e.g. 'Pet Products'")
    parser.add_argument("--description", default="", help="Optional store description for AI")
    parser.add_argument("--store", required=True, help="Shopify domain e.g. my-store.myshopify.com")
    parser.add_argument("--token", required=True, help="Shopify Admin API access token (shpat_...)")
    parser.add_argument("--key", required=True, help="Gemini API key (AIza...)")
    parser.add_argument("--output", default="", help="Optional: save modified ZIP locally (skip Shopify upload)")
    args = parser.parse_args()

    print(f"\n🎨 AI Theme Builder")
    print(f"  Niche : {args.niche}")
    print(f"  Theme : {args.theme}")
    print(f"  Store : {args.store}")
    print()

    # 1. Call AI
    print("Step 1/3 — Calling AI to generate brand identity...")
    with zipfile.ZipFile(args.theme) as zf:
        names = zf.namelist()
        prefix = detect_root_prefix(names)
        settings_key = next((n for n in names if n.endswith("config/settings_data.json")), None)
        color_keys = []
        if settings_key:
            try:
                s = json.loads(zf.read(settings_key))
                color_keys = [k for k in (s.get("current") or s) if k.startswith("colors_")]
            except Exception:
                pass

    ai = call_gemini(args.key, args.niche, args.description, color_keys)
    print(f"  Store name : {ai['storeName']}")
    print(f"  Tagline    : {ai['tagline']}")
    print(f"  Primary    : {ai['colors']['primary']}")
    print()

    # 2. Process ZIP
    print("Step 2/3 — Modifying theme files...")
    files = process_zip(args.theme, ai)
    print(f"  {len(files)} files ready")

    if args.output:
        with zipfile.ZipFile(args.output, "w", zipfile.ZIP_DEFLATED) as zout:
            for key, content in files.items():
                zout.writestr(key, content)
        print(f"  Saved to {args.output}")
        print("\n✅ Done (local only — no Shopify upload)")
        _print_content(ai)
        return

    # 3. Upload to Shopify
    print(f"Step 3/3 — Uploading to Shopify...")
    theme_name = f"{ai['storeName']} - AI ({args.niche})"
    theme_id = create_shopify_theme(args.store, args.token, theme_name)
    print(f"  Created theme ID: {theme_id}")
    uploaded = upload_all(args.store, args.token, theme_id, files)

    print(f"\n✅ Done! {uploaded}/{len(files)} files uploaded")
    print(f"   Theme editor: https://{args.store}/admin/themes/{theme_id}/editor")
    _print_content(ai)


def _print_content(ai: dict):
    print("\n── Generated Content (paste into Shopify editor) ──")
    for label, key in [
        ("Store Name", "storeName"), ("Tagline", "tagline"),
        ("Hero Headline", "heroHeadline"), ("Hero Subtext", "heroSubtext"),
        ("About Text", "aboutText"), ("CTA Button", "cta"), ("Font", "font"),
    ]:
        print(f"  {label}: {ai[key]}")


if __name__ == "__main__":
    main()
