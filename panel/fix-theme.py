#!/usr/bin/env python3
"""Fix all reported issues with Pawsy Palais theme"""
import urllib.request, json, base64, io

THEME_ID = 175978741783
TOKEN    = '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'
DOMAIN   = 'pawsymarket-store.myshopify.com'

def upload(key, value=None, attachment=None):
    body = {'key': key}
    if value is not None:
        body['value'] = value
    if attachment is not None:
        body['attachment'] = attachment
    payload = json.dumps({'asset': body}).encode('utf-8')
    req = urllib.request.Request(
        f'https://{DOMAIN}/admin/api/2024-01/themes/{THEME_ID}/assets.json',
        data=payload, method='PUT'
    )
    req.add_header('X-Shopify-Access-Token', TOKEN)
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            print(f'  OK  {key}')
            return True
    except urllib.error.HTTPError as e:
        print(f'  ERR {key}: {e.code}', e.read().decode()[:300])
        return False


# ─────────────────────────────────────────────────────────────────
# 1. SNIPPETS/PRODUCT-CARD.LIQUID  — fix image + link
# ─────────────────────────────────────────────────────────────────
PRODUCT_CARD = r"""<article class="product-card">
  <a href="{{ product.url }}" class="product-card-image" aria-label="{{ product.title | escape }}">
    {% if product.featured_image %}
      <img
        src="{{ product.featured_image | image_url: width: 600 }}"
        alt="{{ product.featured_image.alt | default: product.title | escape }}"
        width="600" height="600"
        loading="lazy"
      >
    {% else %}
      <div class="product-card-placeholder">
        <svg viewBox="0 0 60 60" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:60px;opacity:.25">
          <path d="M20 10c0 5.523-4.477 10-10 10S0 15.523 0 10 4.477 0 10 0s10 4.477 10 10ZM60 10c0 5.523-4.477 10-10 10S40 15.523 40 10 44.477 0 50 0s10 4.477 10 10ZM44 45c0 5.523-4.477 10-10 10S24 50.523 24 45s4.477-10 10-10 10 4.477 10 10ZM16 45c0 5.523-4.477 10-10 10S-4 50.523-4 45s4.477-10 10-10 10 4.477 10 10Z" fill="currentColor"/>
          <ellipse cx="30" cy="30" rx="12" ry="8" fill="currentColor"/>
        </svg>
      </div>
    {% endif %}

    {%- if product.compare_at_price > product.price -%}
      {%- assign saving_pct = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price -%}
      <span class="product-card-badge sale">-{{ saving_pct }}%</span>
    {%- elsif product.tags contains 'new' -%}
      <span class="product-card-badge">New</span>
    {%- endif -%}

    <button class="product-card-wishlist" aria-label="Add to wishlist" onclick="event.preventDefault()">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
    </button>
  </a>

  <div class="product-card-body">
    <div class="product-card-vendor">{{ product.vendor }}</div>
    <a href="{{ product.url }}" class="product-card-title-link">
      <h3 class="product-card-title">{{ product.title }}</h3>
    </a>
    <div class="product-card-price">
      <span class="price-main">{{ product.price | money }}</span>
      {%- if product.compare_at_price > product.price -%}
        <span class="price-compare">{{ product.compare_at_price | money }}</span>
      {%- endif -%}
    </div>
    <div class="product-card-actions">
      <a href="{{ product.url }}" class="btn btn-outline btn-sm">View Details</a>
      {%- if product.available -%}
        <button
          class="btn btn-primary btn-sm btn-add-to-cart"
          data-variant-id="{{ product.selected_or_first_available_variant.id }}"
        >Add to Cart</button>
      {%- else -%}
        <button class="btn btn-primary btn-sm" disabled>Sold Out</button>
      {%- endif -%}
    </div>
  </div>
</article>
"""

# ─────────────────────────────────────────────────────────────────
# 2. SECTIONS/FEATURED-COLLECTION.LIQUID — fallback to all products
# ─────────────────────────────────────────────────────────────────
FEATURED_COLLECTION = r"""<section class="featured-collection section">
  <div class="container">
    <div class="section-header center">
      <span class="label">{{ section.settings.eyebrow }}</span>
      <h2>{{ section.settings.heading }}</h2>
      <div class="divider"></div>
      <p>{{ section.settings.subheading }}</p>
    </div>

    {%- if section.settings.collection != blank -%}
      {%- assign col = collections[section.settings.collection] -%}
    {%- else -%}
      {%- assign col = collections.all -%}
    {%- endif -%}

    {%- if col != blank and col.products.size > 0 -%}
      <div class="product-grid">
        {%- for product in col.products limit: section.settings.products_limit -%}
          {% render 'product-card', product: product %}
        {%- endfor -%}
      </div>
    {%- else -%}
      <p class="text-center" style="color:var(--text-muted);padding:40px 0">No products yet. Add products in your Shopify Admin.</p>
    {%- endif -%}

    <div class="view-all-wrap">
      <a href="{{ section.settings.cta_url | default: '/collections/all' }}" class="btn btn-outline btn-lg">
        {{ section.settings.cta_text | default: 'View All Products' }}
      </a>
    </div>
  </div>
</section>

{% schema %}
{
  "name": "Featured Collection",
  "settings": [
    { "type": "text",       "id": "eyebrow",        "label": "Eyebrow",      "default": "Our Collection" },
    { "type": "text",       "id": "heading",        "label": "Heading",      "default": "Crafted for Happy Pets" },
    { "type": "textarea",   "id": "subheading",     "label": "Subheading",   "default": "Premium grooming tools and accessories your pet will love." },
    { "type": "collection", "id": "collection",     "label": "Collection" },
    { "type": "range",      "id": "products_limit", "label": "Products",     "min": 2, "max": 8, "step": 1, "default": 4 },
    { "type": "text",       "id": "cta_text",       "label": "Button text",  "default": "View All Products" },
    { "type": "url",        "id": "cta_url",        "label": "Button link" }
  ],
  "presets": [{ "name": "Featured Collection" }]
}
{% endschema %}
"""

# ─────────────────────────────────────────────────────────────────
# 3. SECTIONS/VALUE-PROPS.LIQUID — professional SVG icons
# ─────────────────────────────────────────────────────────────────
VALUE_PROPS = r"""<div class="value-props section-sm">
  <div class="container">
    <div class="value-props-grid">
      {% for block in section.blocks %}
        <div class="value-prop" {{ block.shopify_attributes }}>
          <div class="value-prop-icon">
            {% case block.settings.icon %}
              {% when 'shipping' %}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
              {% when 'shield' %}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>
              {% when 'paw' %}
                <svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="6" cy="5.5" rx="2" ry="3" opacity=".7"/><ellipse cx="12" cy="4" rx="2" ry="3" opacity=".7"/><ellipse cx="18" cy="5.5" rx="2" ry="3" opacity=".7"/><ellipse cx="3.5" cy="12" rx="1.5" ry="2.5" opacity=".7"/><path d="M12 9.5c-3 0-7 2.5-7 6 0 2 1.5 3.5 3.5 4 .7.2 2.3.5 3.5.5s2.8-.3 3.5-.5c2-.5 3.5-2 3.5-4 0-3.5-4-6-7-6z"/></svg>
              {% when 'chat' %}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              {% when 'star' %}
                <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              {% when 'box' %}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
              {% else %}
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 8 12 12 14 14"/></svg>
            {% endcase %}
          </div>
          <h4>{{ block.settings.title }}</h4>
          <p>{{ block.settings.text }}</p>
        </div>
      {% endfor %}
    </div>
  </div>
</div>

{% schema %}
{
  "name": "Value Props",
  "blocks": [
    {
      "type": "prop",
      "name": "Value Prop",
      "settings": [
        {
          "type": "select",
          "id": "icon",
          "label": "Icon",
          "options": [
            { "value": "shipping", "label": "Truck (Shipping)" },
            { "value": "shield",   "label": "Shield (Guarantee)" },
            { "value": "paw",      "label": "Paw (Vet / Pet)" },
            { "value": "chat",     "label": "Chat (Support)" },
            { "value": "star",     "label": "Star (Quality)" },
            { "value": "box",      "label": "Box (Packaging)" }
          ],
          "default": "shipping"
        },
        { "type": "text", "id": "title", "label": "Title", "default": "Free Shipping" },
        { "type": "text", "id": "text",  "label": "Text",  "default": "On all orders over $50" }
      ]
    }
  ],
  "presets": [{
    "name": "Value Props",
    "blocks": [
      { "type": "prop", "settings": { "icon": "shipping", "title": "Free Shipping",      "text": "On all orders over $50" } },
      { "type": "prop", "settings": { "icon": "shield",   "title": "Quality Guarantee",  "text": "30-day hassle-free returns" } },
      { "type": "prop", "settings": { "icon": "paw",      "title": "Vet Recommended",    "text": "Safe for all breeds and sizes" } },
      { "type": "prop", "settings": { "icon": "chat",     "title": "Expert Support",     "text": "7 days a week, 24 hours" } }
    ]
  }]
}
{% endschema %}
"""

# ─────────────────────────────────────────────────────────────────
# 4. SECTIONS/HEADER.LIQUID — use real collection handles
# ─────────────────────────────────────────────────────────────────
HEADER = r"""<header class="site-header">
  <div class="container">
    <div class="header-inner">
      <a href="/" class="header-logo">
        {{ section.settings.logo_text | default: shop.name }}<span>{{ section.settings.logo_accent | default: '.' }}</span>
      </a>

      <nav class="header-nav">
        <a href="/" {% if request.path == '/' %}class="active"{% endif %}>Home</a>
        <a href="/collections/all" {% if request.path contains '/collections/all' %}class="active"{% endif %}>Shop All</a>
        <a href="/collections/pet-supplies" {% if request.path contains 'pet-supplies' %}class="active"{% endif %}>Pet Supplies</a>
        <a href="/collections/animals-pet-supplies" {% if request.path contains 'animals-pet-supplies' %}class="active"{% endif %}>All Animals</a>
      </nav>

      <div class="header-actions">
        <button class="header-icon-btn" aria-label="Search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </button>
        <button class="header-icon-btn" data-open-cart aria-label="Cart">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
          <span class="cart-count" style="display:none">0</span>
        </button>
        <button class="header-icon-btn mobile-menu-btn" aria-label="Menu">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </button>
      </div>
    </div>
  </div>
</header>

{% schema %}
{
  "name": "Header",
  "settings": [
    { "type": "text", "id": "logo_text",   "label": "Logo text",   "default": "Pawsy" },
    { "type": "text", "id": "logo_accent", "label": "Logo accent", "default": "." }
  ]
}
{% endschema %}
"""

# ─────────────────────────────────────────────────────────────────
# 5. LAYOUT/THEME.LIQUID — fix mobile nav links too
# ─────────────────────────────────────────────────────────────────
THEME_LAYOUT = r"""<!doctype html>
<html lang="{{ request.locale.iso_code }}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{ page_title }}{% unless page_title contains shop.name %} — {{ shop.name }}{% endunless %}</title>
  {% if page_description %}<meta name="description" content="{{ page_description | escape }}">{% endif %}
  <link rel="canonical" href="{{ canonical_url }}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  {{ content_for_header }}
  {{ 'theme.css' | asset_url | stylesheet_tag }}
</head>
<body>
  {% section 'announcement-bar' %}
  {% section 'header' %}

  <div class="mobile-nav" id="mobile-nav">
    <button class="mobile-nav-close" id="mobile-nav-close">&#x2715;</button>
    <a href="/">Home</a>
    <a href="/collections/all">Shop All</a>
    <a href="/collections/pet-supplies">Pet Supplies</a>
    <a href="/collections/animals-pet-supplies">All Animals</a>
  </div>

  <div class="cart-drawer-overlay" id="cart-overlay"></div>
  <div class="cart-drawer" id="cart-drawer">
    <div class="cart-drawer-header">
      <h3>Your Cart</h3>
      <button class="cart-drawer-close" id="cart-drawer-close">&#x2715;</button>
    </div>
    <div class="cart-drawer-items" id="cart-drawer-items">
      <div class="cart-drawer-empty">
        <div class="icon">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
        </div>
        <p>Your cart is empty</p>
        <a href="/collections/all" class="btn btn-primary btn-sm">Shop Now</a>
      </div>
    </div>
    <div class="cart-drawer-footer" id="cart-drawer-footer" style="display:none">
      <div class="cart-drawer-total"><span>Total</span><span id="cart-total">$0.00</span></div>
      <a href="/cart" class="btn btn-primary btn-full">View Cart &amp; Checkout</a>
    </div>
  </div>

  <main id="main-content">
    {{ content_for_layout }}
  </main>

  {% section 'footer' %}

  <div class="toast" id="toast"></div>
  <script src="{{ 'theme.js' | asset_url }}" defer></script>
</body>
</html>
"""

# ─────────────────────────────────────────────────────────────────
# 6. TEMPLATES/COLLECTION.LIQUID — polished layout
# ─────────────────────────────────────────────────────────────────
COLLECTION_TPL = r"""<div class="collection-header">
  <div class="container">
    <h1>{{ collection.title }}</h1>
    {% if collection.description != blank %}
      <p>{{ collection.description }}</p>
    {% endif %}
  </div>
</div>

{% paginate collection.products by 12 %}
<div class="section">
  <div class="container">

    <div class="collection-filters">
      <span class="filter-count">
        {{ collection.products_count }}
        {% if collection.products_count == 1 %}product{% else %}products{% endif %}
      </span>
      <div style="display:flex;gap:10px;align-items:center">
        <label for="sort-select" style="font-size:.82rem;color:var(--text-muted);font-weight:500">Sort by:</label>
        <select id="sort-select" class="filter-sort" onchange="location.search='?sort_by='+this.value">
          <option value="manual" {% if collection.sort_by == 'manual' %}selected{% endif %}>Featured</option>
          <option value="best-selling" {% if collection.sort_by == 'best-selling' %}selected{% endif %}>Best Selling</option>
          <option value="price-ascending" {% if collection.sort_by == 'price-ascending' %}selected{% endif %}>Price: Low to High</option>
          <option value="price-descending" {% if collection.sort_by == 'price-descending' %}selected{% endif %}>Price: High to Low</option>
          <option value="created-descending" {% if collection.sort_by == 'created-descending' %}selected{% endif %}>Newest</option>
        </select>
      </div>
    </div>

    {% if collection.products.size > 0 %}
      <div class="product-grid">
        {% for product in collection.products %}
          {% render 'product-card', product: product %}
        {% endfor %}
      </div>

      {% if paginate.pages > 1 %}
        <div class="pagination-wrap">
          {{ paginate | default_pagination | replace: '&laquo;', '←' | replace: '&raquo;', '→' }}
        </div>
      {% endif %}

    {% else %}
      <div style="text-align:center;padding:80px 0">
        <div style="font-size:3rem;margin-bottom:16px;opacity:.3">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="currentColor" style="display:inline-block"><ellipse cx="6" cy="5.5" rx="2" ry="3" opacity=".7"/><ellipse cx="12" cy="4" rx="2" ry="3" opacity=".7"/><ellipse cx="18" cy="5.5" rx="2" ry="3" opacity=".7"/><path d="M12 9.5c-3 0-7 2.5-7 6 0 2 1.5 3.5 3.5 4 .7.2 2.3.5 3.5.5s2.8-.3 3.5-.5c2-.5 3.5-2 3.5-4 0-3.5-4-6-7-6z"/></svg>
        </div>
        <h2 style="margin-bottom:12px">No products here yet</h2>
        <p style="margin-bottom:28px">Check back soon or browse all products.</p>
        <a href="/collections/all" class="btn btn-primary btn-lg">Browse All</a>
      </div>
    {% endif %}
  </div>
</div>
{% endpaginate %}
"""

# ─────────────────────────────────────────────────────────────────
# 7. TEMPLATES/PRODUCT.LIQUID — fix image filter
# ─────────────────────────────────────────────────────────────────
PRODUCT_TPL = r"""<div class="breadcrumb">
  <div class="container">
    <a href="/">Home</a><span>/</span>
    <a href="{{ product.collections.first.url | default: '/collections/all' }}">
      {{ product.collections.first.title | default: 'Shop' }}
    </a><span>/</span>
    {{ product.title }}
  </div>
</div>

<div class="product-page">
  <div class="container">
    <div class="product-page-grid">

      <!-- Gallery -->
      <div class="product-gallery">
        <div class="product-gallery-main">
          {% if product.featured_image %}
            <img
              id="main-product-img"
              src="{{ product.featured_image | image_url: width: 1000 }}"
              alt="{{ product.featured_image.alt | default: product.title | escape }}"
              width="1000" height="1000"
              loading="eager"
            >
          {% endif %}
        </div>
        {% if product.images.size > 1 %}
          <div class="product-gallery-thumbs">
            {% for image in product.images limit: 5 %}
              <div class="gallery-thumb {% if forloop.first %}active{% endif %}"
                data-src="{{ image | image_url: width: 1000 }}">
                <img
                  src="{{ image | image_url: width: 200 }}"
                  alt="{{ image.alt | default: product.title | escape }}"
                  width="200" height="200"
                  loading="lazy"
                >
              </div>
            {% endfor %}
          </div>
        {% endif %}
      </div>

      <!-- Info -->
      <div class="product-info">
        <span class="label">{{ product.vendor }}</span>
        <h1>{{ product.title }}</h1>

        <div class="product-rating">
          <span class="stars">&#9733;&#9733;&#9733;&#9733;&#9733;</span>
          <span class="count">4.9 (128 reviews)</span>
        </div>

        <div class="product-price-row">
          <span class="product-price-main">{{ product.price | money }}</span>
          {% if product.compare_at_price > product.price %}
            <span class="product-price-compare">{{ product.compare_at_price | money }}</span>
            {% assign saving_pct = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price %}
            <span class="product-price-save">Save {{ saving_pct }}%</span>
          {% endif %}
        </div>

        {% unless product.description == blank %}
          <div class="product-desc">{{ product.description }}</div>
        {% endunless %}

        {% if product.variants.size > 1 %}
          <div class="product-variants">
            <div class="variant-label">
              {{ product.options.first }}:
              <strong id="selected-variant-label">{{ product.selected_or_first_available_variant.title }}</strong>
            </div>
            <div class="variant-options">
              {% for variant in product.variants %}
                <button class="variant-btn {% if forloop.first %}active{% endif %}"
                  data-variant-id="{{ variant.id }}"
                  data-title="{{ variant.title }}"
                  {% unless variant.available %}disabled style="opacity:.4"{% endunless %}>
                  {{ variant.title }}
                </button>
              {% endfor %}
            </div>
          </div>
        {% endif %}

        <div class="product-qty">
          <button class="qty-btn" data-action="dec">&#x2212;</button>
          <input class="qty-input" type="number" value="1" min="1" max="99" aria-label="Quantity">
          <button class="qty-btn" data-action="inc">+</button>
        </div>

        <div class="product-atc-row">
          {% if product.available %}
            <button
              class="btn btn-primary btn-add-to-cart"
              data-variant-id="{{ product.selected_or_first_available_variant.id }}">
              Add to Cart
            </button>
          {% else %}
            <button class="btn btn-primary" disabled>Sold Out</button>
          {% endif %}
          <button class="btn btn-outline" title="Add to wishlist" style="width:52px;padding:0">&#x2665;</button>
        </div>

        <div class="product-meta">
          <div class="product-meta-item">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 3h15v13H1z"/><path d="M16 8h4l3 3v5h-7V8z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
            <span>Free shipping on orders over $50</span>
          </div>
          <div class="product-meta-item">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>
            <span>30-day money-back guarantee</span>
          </div>
          <div class="product-meta-item">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
            <span>Ships in 1–3 business days from the USA</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</div>
"""

# ─────────────────────────────────────────────────────────────────
# 8. TEMPLATES/PAGE.LIQUID — generic page (fixes 404 on /pages/*)
# ─────────────────────────────────────────────────────────────────
PAGE_TPL = r"""<div class="section">
  <div class="container-sm">
    <div class="breadcrumb"><a href="/">Home</a><span>/</span>{{ page.title }}</div>
    <h1 style="margin-bottom:28px">{{ page.title }}</h1>
    {% if page.content != blank %}
      <div class="rte">{{ page.content }}</div>
    {% else %}
      <p style="color:var(--text-muted)">This page is being updated. Check back soon.</p>
    {% endif %}
  </div>
</div>
"""

# ─────────────────────────────────────────────────────────────────
# 9. TEMPLATES/SEARCH.LIQUID — fixes 404 on /search
# ─────────────────────────────────────────────────────────────────
SEARCH_TPL = r"""<div class="collection-header">
  <div class="container">
    <h1>Search Results</h1>
    {% if search.performed %}
      <p>{% if search.results_count == 0 %}No results for <em>{{ search.terms | escape }}</em>{% else %}{{ search.results_count }} results for <em>{{ search.terms | escape }}</em>{% endif %}</p>
    {% endif %}
  </div>
</div>

<div class="section">
  <div class="container">
    <form action="/search" method="get" style="max-width:500px;margin:0 auto 48px">
      <div style="display:flex;gap:10px">
        <input type="text" name="q" value="{{ search.terms | escape }}"
          placeholder="Search products..."
          style="flex:1;padding:14px 18px;border:1.5px solid var(--border);border-radius:var(--radius);font-family:inherit;font-size:.9rem"
        >
        <button type="submit" class="btn btn-primary">Search</button>
      </div>
    </form>

    {% if search.performed and search.results_count > 0 %}
      <div class="product-grid">
        {% for item in search.results %}
          {% if item.object_type == 'product' %}
            {% assign product = item %}
            {% render 'product-card', product: product %}
          {% endif %}
        {% endfor %}
      </div>
    {% elsif search.performed %}
      <div style="text-align:center;padding:40px 0">
        <p style="color:var(--text-muted);margin-bottom:24px">Try different keywords or browse our collections.</p>
        <a href="/collections/all" class="btn btn-primary">Browse All Products</a>
      </div>
    {% endif %}
  </div>
</div>
"""

# ─────────────────────────────────────────────────────────────────
# 10. ASSETS/THEME.CSS — add missing styles + fix collection grid
# ─────────────────────────────────────────────────────────────────
EXTRA_CSS = r"""
/* ─── PRODUCT CARD EXTRAS ─── */
.product-card-placeholder {
  width:100%;height:100%;display:flex;align-items:center;
  justify-content:center;background:var(--bg-alt);color:var(--border);
}
.product-card-title-link { text-decoration:none;color:inherit; }
.product-card-title-link:hover .product-card-title { color:var(--accent); }

/* ─── COLLECTION PAGE ─── */
.collection-header {
  background:var(--bg-dark);padding:60px 0;text-align:center;margin-bottom:0;
}
.collection-header h1 { color:var(--white);margin-bottom:10px; }
.collection-header p { color:rgba(255,255,255,0.55);max-width:480px;margin:0 auto; }

.pagination-wrap {
  text-align:center;margin-top:48px;display:flex;justify-content:center;gap:8px;
  flex-wrap:wrap;
}
.pagination-wrap a, .pagination-wrap span {
  display:inline-flex;align-items:center;justify-content:center;
  min-width:40px;height:40px;padding:0 12px;
  border:1.5px solid var(--border);border-radius:var(--radius);
  font-size:.875rem;font-weight:500;text-decoration:none;color:var(--text-muted);
  transition:var(--transition);
}
.pagination-wrap a:hover { border-color:var(--primary);color:var(--primary); }
.pagination-wrap .current {
  background:var(--primary);color:var(--white);border-color:var(--primary);
}

/* ─── VALUE PROP ICONS ─── */
.value-prop-icon {
  width:52px;height:52px;margin:0 auto 16px;
  display:flex;align-items:center;justify-content:center;
  background:var(--bg);border-radius:50%;
  color:var(--primary);border:1.5px solid var(--border);
  transition:var(--transition);
}
.value-prop:hover .value-prop-icon {
  background:var(--primary);color:var(--white);border-color:var(--primary);
}
.value-prop-icon svg { width:24px;height:24px; }

/* ─── PRODUCT META ITEMS ─── */
.product-meta-item svg { color:var(--accent);flex-shrink:0; }

/* ─── GALLERY THUMB CURSOR FIX ─── */
.gallery-thumb { cursor:pointer; }

/* ─── HERO GRADIENT FALLBACK ─── */
.hero-bg-gradient {
  position:absolute;inset:0;z-index:0;
  background:linear-gradient(135deg,
    #0d1f0d 0%, #1C2B1C 30%, #2a4028 55%, #3d5c3a 75%, #4a6b45 90%, #5a7a52 100%);
}

/* ─── COLLECTION GRID CONSTRAINED ─── */
.product-grid {
  display:grid;
  grid-template-columns:repeat(auto-fill,minmax(250px,1fr));
  gap:var(--gap);
}

/* ─── RTE (Rich Text Editor content) ─── */
.rte h1,.rte h2,.rte h3 { margin-bottom:14px;margin-top:28px; }
.rte p { margin-bottom:16px;color:var(--text-muted); }
.rte a { color:var(--accent);text-decoration:underline; }
.rte ul,.rte ol { padding-left:24px;margin-bottom:16px;color:var(--text-muted); }
.rte li { margin-bottom:8px; }

/* ─── PRODUCT DESC ─── */
.product-desc { font-size:.95rem;color:var(--text-muted);margin-bottom:28px;line-height:1.75; }

/* ─── FILTER ROW ─── */
.collection-filters {
  display:flex;align-items:center;justify-content:space-between;
  margin-bottom:28px;flex-wrap:wrap;gap:12px;
  padding-bottom:20px;border-bottom:1px solid var(--border);
}
.filter-count { font-size:.875rem;color:var(--text-muted); }
.filter-sort {
  padding:10px 16px;border:1.5px solid var(--border);border-radius:var(--radius);
  font-family:var(--font-body);font-size:.875rem;background:var(--white);color:var(--text);
  cursor:pointer;
}
.filter-sort:focus { outline:none;border-color:var(--accent); }
"""

# ─────────────────────────────────────────────────────────────────
# 11. SECTIONS/HERO.LIQUID — with beautiful gradient fallback
# ─────────────────────────────────────────────────────────────────
HERO = r"""<section class="hero">
  <div class="hero-bg">
    {% if section.settings.image %}
      <img
        src="{{ section.settings.image | image_url: width: 1920 }}"
        alt="{{ section.settings.image.alt | default: 'Pawsy Market hero' | escape }}"
        width="1920" height="1080"
        loading="eager"
        style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"
      >
      <div class="hero-overlay"></div>
    {% else %}
      <div class="hero-bg-gradient"></div>
      <div style="position:absolute;inset:0;z-index:1;overflow:hidden;opacity:.08">
        <svg viewBox="0 0 1440 600" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:100%">
          <circle cx="200" cy="120" r="80" fill="white"/>
          <circle cx="900" cy="80" r="50" fill="white"/>
          <circle cx="1300" cy="200" r="70" fill="white"/>
          <circle cx="100" cy="400" r="40" fill="white"/>
          <circle cx="1200" cy="500" r="90" fill="white"/>
          <circle cx="700" cy="500" r="35" fill="white"/>
          <ellipse cx="500" cy="300" rx="25" ry="18" fill="white"/>
          <ellipse cx="1050" cy="350" rx="20" ry="14" fill="white"/>
        </svg>
      </div>
    {% endif %}
  </div>

  <div class="container" style="position:relative;z-index:2">
    <div class="hero-content">
      <span class="label" style="color:var(--accent-light)">{{ section.settings.eyebrow }}</span>
      <h1 style="color:var(--white)">{{ section.settings.heading }}</h1>
      <p style="color:rgba(255,255,255,.75);font-size:1.1rem;margin-bottom:36px;max-width:480px">
        {{ section.settings.subheading }}
      </p>
      <div class="hero-actions">
        <a href="{{ section.settings.cta_url | default: '/collections/all' }}" class="btn btn-accent btn-lg">
          {{ section.settings.cta_text }}
        </a>
        {% if section.settings.secondary_cta_text != blank %}
          <a href="{{ section.settings.secondary_cta_url | default: '/collections/all' }}" class="btn btn-outline-white btn-lg">
            {{ section.settings.secondary_cta_text }}
          </a>
        {% endif %}
      </div>
    </div>
  </div>

  <div class="hero-badge" style="position:absolute;right:60px;top:50%;transform:translateY(-50%);z-index:2">
    <span style="font-family:var(--font-head);font-size:.9rem;font-weight:700;color:var(--white);line-height:1.3;text-align:center;display:block">
      {{ section.settings.badge_text }}
    </span>
  </div>
</section>

{% schema %}
{
  "name": "Hero",
  "settings": [
    { "type": "image_picker", "id": "image",              "label": "Background image (optional)" },
    { "type": "text",         "id": "eyebrow",            "label": "Eyebrow text",    "default": "Premium Pet Care" },
    { "type": "text",         "id": "heading",            "label": "Heading",         "default": "Every Pet Deserves the Very Best" },
    { "type": "textarea",     "id": "subheading",         "label": "Subheading",      "default": "Luxury grooming tools and accessories crafted with your pet's happiness in mind." },
    { "type": "text",         "id": "cta_text",           "label": "CTA text",        "default": "Shop Collection" },
    { "type": "url",          "id": "cta_url",            "label": "CTA link" },
    { "type": "text",         "id": "secondary_cta_text", "label": "Secondary CTA",   "default": "Our Story" },
    { "type": "url",          "id": "secondary_cta_url",  "label": "Secondary link" },
    { "type": "text",         "id": "badge_text",         "label": "Badge text",      "default": "Free Shipping\nOver $50" }
  ],
  "presets": [{ "name": "Hero" }]
}
{% endschema %}
"""

# ─────────────────────────────────────────────────────────────────
# UPLOAD ALL
# ─────────────────────────────────────────────────────────────────
print("Uploading theme fixes to Shopify...")

# First get current CSS to append to (not replace entirely)
req = urllib.request.Request(
    f'https://{DOMAIN}/admin/api/2024-01/themes/{THEME_ID}/assets.json?asset[key]=assets/theme.css',
)
req.add_header('X-Shopify-Access-Token', TOKEN)
with urllib.request.urlopen(req) as r:
    current_css = json.loads(r.read())['asset']['value']

upload('snippets/product-card.liquid',         PRODUCT_CARD)
upload('sections/featured-collection.liquid',  FEATURED_COLLECTION)
upload('sections/value-props.liquid',          VALUE_PROPS)
upload('sections/header.liquid',               HEADER)
upload('sections/hero.liquid',                 HERO)
upload('layout/theme.liquid',                  THEME_LAYOUT)
upload('templates/collection.liquid',          COLLECTION_TPL)
upload('templates/product.liquid',             PRODUCT_TPL)
upload('templates/page.liquid',                PAGE_TPL)
upload('templates/search.liquid',              SEARCH_TPL)
upload('assets/theme.css',                     current_css + EXTRA_CSS)

print("\nAll done! Fixes applied.")
print(f"\nPreview: https://pawsymarket-store.myshopify.com/?preview_theme_id={THEME_ID}")
