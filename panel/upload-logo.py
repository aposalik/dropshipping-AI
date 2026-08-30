#!/usr/bin/env python3
"""Upload Pawsy Market logo to theme + update store name"""
import urllib.request, json, base64

THEME_ID = 175978741783
TOKEN    = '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'
DOMAIN   = 'pawsymarket-store.myshopify.com'
LOGO_PATH = r'C:\Users\PC\.openclaw\workspace\.openclaw-cli-images\4bf5d0025c20e310cb2b4e3e3e112127366f27bca2197b8f210db20bd23d3c95.png'

def api(method, endpoint, body=None):
    url = f'https://{DOMAIN}/admin/api/2024-01/{endpoint}'
    data = json.dumps(body).encode('utf-8') if body else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('X-Shopify-Access-Token', TOKEN)
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read()), r.status
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode()), e.code

def upload_asset(key, value=None, attachment=None):
    body = {'asset': {'key': key}}
    if value:      body['asset']['value']      = value
    if attachment: body['asset']['attachment'] = attachment
    payload = json.dumps(body).encode('utf-8')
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
        print(f'  ERR {key}: {e.code}', e.read().decode()[:200])
        return False

# ─── 1. Upload logo image as theme asset ───────────────────────
print("1. Uploading logo image...")
with open(LOGO_PATH, 'rb') as f:
    img_b64 = base64.b64encode(f.read()).decode('utf-8')

upload_asset('assets/logo.png', attachment=img_b64)

# ─── 2. Update store name via API ──────────────────────────────
print("\n2. Updating store name...")
result, status = api('PUT', 'shop.json', {'shop': {'name': 'Pawsy Market'}})
if status == 200:
    print(f'  OK  Store name → {result["shop"]["name"]}')
else:
    print(f'  NOTE: Store name API returned {status} — may need manual change in Shopify Admin → Settings → Store details')
    print(f'        Response: {str(result)[:200]}')

# ─── 3. Update header to show logo image ───────────────────────
print("\n3. Updating header with logo image...")

HEADER = r"""<header class="site-header">
  <div class="container">
    <div class="header-inner">

      <a href="/" class="header-logo" aria-label="Pawsy Market home">
        <img
          src="{{ 'logo.png' | asset_url }}"
          alt="Pawsy Market"
          class="header-logo-img"
          width="44"
          height="44"
          loading="eager"
        >
        <span class="header-logo-text">Pawsy<span class="header-logo-accent"> Market</span></span>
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
    { "type": "text", "id": "logo_text",   "label": "Brand name",  "default": "Pawsy" },
    { "type": "text", "id": "logo_accent", "label": "Name suffix", "default": " Market" }
  ]
}
{% endschema %}
"""

# ─── 4. CSS patch for logo in header ───────────────────────────
LOGO_CSS = r"""
/* ── LOGO IMAGE IN HEADER ── */
.header-logo {
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
}
.header-logo-img {
  width: 44px;
  height: 44px;
  object-fit: contain;
  flex-shrink: 0;
  border-radius: 6px;
}
.header-logo-text {
  font-family: var(--font-head);
  font-size: 1.35rem;
  font-weight: 700;
  color: var(--white);
  letter-spacing: -.01em;
  line-height: 1;
}
.header-logo-accent {
  color: var(--accent);
}
@media (max-width: 480px) {
  .header-logo-text { font-size: 1.1rem; }
  .header-logo-img  { width: 36px; height: 36px; }
}
"""

upload_asset('sections/header.liquid', value=HEADER)

# Append CSS patch
req = urllib.request.Request(
    f'https://{DOMAIN}/admin/api/2024-01/themes/{THEME_ID}/assets.json?asset[key]=assets/theme.css',
)
req.add_header('X-Shopify-Access-Token', TOKEN)
with urllib.request.urlopen(req) as r:
    current_css = json.loads(r.read())['asset']['value']

upload_asset('assets/theme.css', value=current_css + LOGO_CSS)

print("\nAll done!")
print(f"Preview: https://pawsymarket-store.myshopify.com/?preview_theme_id={THEME_ID}")
print("\nNOTE: To rename store in Shopify Admin:")
print("  Admin → Settings → Store details → Store name → 'Pawsy Market' → Save")
