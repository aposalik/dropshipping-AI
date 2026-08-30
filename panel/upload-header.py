#!/usr/bin/env python3
import urllib.request, json

THEME_ID = 175978741783
TOKEN    = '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'
DOMAIN   = 'pawsymarket-store.myshopify.com'

def upload_asset(key, value):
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

HEADER = """<header class="site-header">
  <div class="container">
    <div class="header-inner">

      <a href="/" class="header-logo" aria-label="Pawsy Market home">
        {% assign logo_url = 'logo.png' | asset_url %}
        <img src="{{ logo_url }}" alt="Pawsy Market" class="header-logo-img" width="44" height="44" loading="eager">
        <span class="header-logo-text">Pawsy<span class="header-logo-accent"> Market</span></span>
      </a>

      <nav class="header-nav">
        <a href="/" {% if request.path == '/' %}class="active"{% endif %}>Home</a>
        <a href="/collections/all" {% if request.path contains '/collections/all' %}class="active"{% endif %}>Shop All</a>
        <a href="/collections/pet-supplies" {% if request.path contains 'pet-supplies' %}class="active"{% endif %}>Pet Supplies</a>
        <a href="/collections/animals-pet-supplies" {% if request.path contains 'animals-pet-supplies' %}class="active"{% endif %}>All Animals</a>
      </nav>

      <div class="header-actions">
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
  "settings": []
}
{% endschema %}
"""

upload_asset('sections/header.liquid', HEADER)
print(f"Preview: https://pawsymarket-store.myshopify.com/?preview_theme_id={THEME_ID}")
