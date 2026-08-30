#!/usr/bin/env python3
"""Redesign product cards to compact square format"""
import urllib.request, json

THEME_ID = 175978741783
TOKEN    = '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'
DOMAIN   = 'pawsymarket-store.myshopify.com'

def upload(key, value):
    payload = json.dumps({'asset': {'key': key, 'value': value}}).encode('utf-8')
    req = urllib.request.Request(
        f'https://{DOMAIN}/admin/api/2024-01/themes/{THEME_ID}/assets.json',
        data=payload, method='PUT'
    )
    req.add_header('X-Shopify-Access-Token', TOKEN)
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print(f'  OK  {key}')
    except urllib.error.HTTPError as e:
        print(f'  ERR {key}: {e.code}', e.read().decode()[:300])

# ─────────────────────────────────────────────────────────────────
# SNIPPET: product-card.liquid — compact square card
# ─────────────────────────────────────────────────────────────────
PRODUCT_CARD = r"""<article class="pcard">
  <a href="{{ product.url }}" class="pcard__img-wrap" aria-label="{{ product.title | escape }}">
    {% if product.featured_image %}
      <img
        src="{{ product.featured_image | image_url: width: 600 }}"
        alt="{{ product.featured_image.alt | default: product.title | escape }}"
        width="600" height="600"
        loading="lazy"
      >
    {% else %}
      <div class="pcard__img-placeholder">
        <svg viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg"><ellipse cx="6" cy="5.5" rx="2" ry="3" fill="currentColor" opacity=".4"/><ellipse cx="12" cy="4" rx="2" ry="3" fill="currentColor" opacity=".4"/><ellipse cx="18" cy="5.5" rx="2" ry="3" fill="currentColor" opacity=".4"/><ellipse cx="3.5" cy="12" rx="1.5" ry="2.5" fill="currentColor" opacity=".4"/><path d="M12 9.5c-3 0-7 2.5-7 6 0 2 1.5 3.5 3.5 4 .7.2 2.3.5 3.5.5s2.8-.3 3.5-.5c2-.5 3.5-2 3.5-4 0-3.5-4-6-7-6z" fill="currentColor" opacity=".4"/></svg>
      </div>
    {% endif %}

    {%- if product.compare_at_price > product.price -%}
      {%- assign pct = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price -%}
      <span class="pcard__badge pcard__badge--sale">-{{ pct }}%</span>
    {%- elsif product.available == false -%}
      <span class="pcard__badge pcard__badge--sold">Sold Out</span>
    {%- endif -%}
  </a>

  <div class="pcard__body">
    <a href="{{ product.url }}" class="pcard__title">{{ product.title }}</a>

    {%- if product.description != blank -%}
      <p class="pcard__desc">{{ product.description | strip_html | truncate: 72 }}</p>
    {%- endif -%}

    <div class="pcard__footer">
      <div class="pcard__price">
        <span class="pcard__price-main">{{ product.price | money }}</span>
        {%- if product.compare_at_price > product.price -%}
          <span class="pcard__price-compare">{{ product.compare_at_price | money }}</span>
        {%- endif -%}
      </div>

      {%- if product.available -%}
        <button
          class="pcard__atc"
          data-variant-id="{{ product.selected_or_first_available_variant.id }}"
          aria-label="Add {{ product.title | escape }} to cart"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      {%- else -%}
        <button class="pcard__atc pcard__atc--disabled" disabled aria-label="Sold out">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
      {%- endif -%}
    </div>
  </div>
</article>
"""

# ─────────────────────────────────────────────────────────────────
# CSS PATCH — square card styles (appended to existing CSS)
# ─────────────────────────────────────────────────────────────────
CARD_CSS = r"""

/* ══════════════════════════════════════════════════════
   COMPACT SQUARE PRODUCT CARD  (.pcard)
   ══════════════════════════════════════════════════════ */

.product-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 20px;
}

.pcard {
  background: var(--white);
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  transition: box-shadow .2s ease, transform .2s ease;
  position: relative;
}
.pcard:hover {
  box-shadow: 0 8px 28px rgba(0,0,0,.1);
  transform: translateY(-3px);
}

/* — square image — */
.pcard__img-wrap {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  overflow: hidden;
  background: #f4f4f0;
  text-decoration: none;
  flex-shrink: 0;
}
.pcard__img-wrap img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform .35s ease;
  display: block;
}
.pcard:hover .pcard__img-wrap img {
  transform: scale(1.06);
}

.pcard__img-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--border);
}
.pcard__img-placeholder svg { width: 52px; height: 52px; }

/* — badges — */
.pcard__badge {
  position: absolute;
  top: 10px;
  left: 10px;
  font-size: .7rem;
  font-weight: 700;
  letter-spacing: .04em;
  text-transform: uppercase;
  padding: 3px 9px;
  border-radius: 20px;
  pointer-events: none;
  z-index: 2;
}
.pcard__badge--sale  { background: var(--accent); color: var(--primary); }
.pcard__badge--sold  { background: #6b7280; color: #fff; }

/* — body — */
.pcard__body {
  padding: 14px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}

.pcard__title {
  font-family: var(--font-head);
  font-size: .92rem;
  font-weight: 600;
  color: var(--text);
  text-decoration: none;
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.pcard__title:hover { color: var(--accent); }

.pcard__desc {
  font-size: .78rem;
  color: var(--text-muted);
  line-height: 1.5;
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* — footer row — */
.pcard__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}

.pcard__price { display: flex; align-items: baseline; gap: 6px; }
.pcard__price-main {
  font-size: .95rem;
  font-weight: 700;
  color: var(--primary);
  font-family: var(--font-head);
}
.pcard__price-compare {
  font-size: .78rem;
  color: var(--text-muted);
  text-decoration: line-through;
}

/* — add-to-cart button (circle icon) — */
.pcard__atc {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: none;
  background: var(--primary);
  color: var(--white);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background .2s, transform .15s;
}
.pcard__atc:hover   { background: var(--accent); transform: scale(1.1); }
.pcard__atc:active  { transform: scale(.95); }
.pcard__atc--disabled {
  background: var(--border);
  cursor: not-allowed;
}
.pcard__atc--disabled:hover { background: var(--border); transform: none; }

/* responsive tightening */
@media (max-width: 480px) {
  .product-grid { grid-template-columns: repeat(2, 1fr); gap: 14px; }
  .pcard__body  { padding: 10px; }
  .pcard__title { font-size: .85rem; }
}
"""

# Fetch current CSS and append patch
req = urllib.request.Request(
    f'https://{DOMAIN}/admin/api/2024-01/themes/{THEME_ID}/assets.json?asset[key]=assets/theme.css',
)
req.add_header('X-Shopify-Access-Token', TOKEN)
with urllib.request.urlopen(req) as r:
    current_css = json.loads(r.read())['asset']['value']

print("Uploading compact square card redesign...")
upload('snippets/product-card.liquid', PRODUCT_CARD)
upload('assets/theme.css', current_css + CARD_CSS)
print("\nDone. Cards are now compact squares.")
print(f"Preview: https://pawsymarket-store.myshopify.com/?preview_theme_id={THEME_ID}")
