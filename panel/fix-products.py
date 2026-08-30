#!/usr/bin/env python3
"""
Fix all products:
1. Vendor -> "Pawsy Market"
2. compare_at_price -> 25% above sell price (where missing or equal to price)
"""
import urllib.request, json, math, sys
sys.stdout.reconfigure(encoding='utf-8')

TOKEN  = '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'
DOMAIN = 'pawsymarket-store.myshopify.com'
MARKUP = 1.25   # 25% above sell price for compare_at

def shopify(method, path, body=None):
    url = f'https://{DOMAIN}/admin/api/2024-01/{path}'
    data = json.dumps(body).encode('utf-8') if body else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header('X-Shopify-Access-Token', TOKEN)
    req.add_header('Content-Type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read()), r.status
    except urllib.error.HTTPError as e:
        return {'error': e.read().decode()[:300]}, e.code

# ── Fetch all products ──────────────────────────────────────────
res, _ = shopify('GET', 'products.json?limit=50&fields=id,title,vendor,variants')
products = res['products']
print(f"Found {len(products)} products\n")

for p in products:
    pid      = p['id']
    title    = p['title'][:55]
    vendor   = p['vendor']
    variants = p['variants']

    print(f">> {title}")
    print(f"  Vendor: {vendor!r}")

    # ── 1. Fix vendor ──────────────────────────────────────────
    need_vendor = vendor != 'Pawsy Market'
    if need_vendor:
        r, status = shopify('PUT', f'products/{pid}.json',
                            {'product': {'id': pid, 'vendor': 'Pawsy Market'}})
        if status == 200:
            print(f"  Vendor → 'Pawsy Market'  OK")
        else:
            print(f"  Vendor ERR {status}: {r.get('error','')[:120]}")

    # ── 2. Fix compare_at_price on each variant ────────────────
    variants_to_fix = []
    for v in variants:
        price      = float(v['price'])
        compare    = float(v['compare_at_price']) if v.get('compare_at_price') else None
        # Fix if compare is missing OR equals price (no urgency)
        if compare is None or abs(compare - price) < 0.01:
            new_compare = round(math.ceil(price * MARKUP * 100) / 100, 2)
            variants_to_fix.append({
                'id': v['id'],
                'compare_at_price': f'{new_compare:.2f}'
            })

    if variants_to_fix:
        r, status = shopify('PUT', f'products/{pid}.json',
                            {'product': {'id': pid, 'variants': variants_to_fix}})
        if status == 200:
            sample = variants_to_fix[0]
            # show original → new for first variant
            orig = float([v for v in variants if v['id'] == sample['id']][0]['price'])
            print(f"  Compare prices → +25% on {len(variants_to_fix)} variant(s)  "
                  f"(e.g. ${orig:.2f} → ${sample['compare_at_price']} compare)  OK")
        else:
            print(f"  Compare ERR {status}: {r.get('errors', r.get('error',''))[:120]}")
    else:
        print(f"  Compare prices already set — skipped")

    if not need_vendor and not variants_to_fix:
        print("  Nothing to fix")
    print()

print("All done.")
