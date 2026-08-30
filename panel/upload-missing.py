#!/usr/bin/env python3
import urllib.request, json

THEME_ID = 175978741783
TOKEN    = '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'
DOMAIN   = 'pawsymarket-store.myshopify.com'

HERO = r"""<section class="hero">
  <div class="hero-bg">
    {% if section.settings.image %}
      <img src="{{ section.settings.image | img_url: '1920x' }}" alt="{{ section.settings.image.alt | escape }}" loading="eager">
    {% endif %}
  </div>
  <div class="hero-overlay"></div>
  <div class="container">
    <div class="hero-content">
      <span class="label">{{ section.settings.eyebrow }}</span>
      <h1>{{ section.settings.heading }}</h1>
      <p>{{ section.settings.subheading }}</p>
      <div class="hero-actions">
        <a href="{{ section.settings.cta_url }}" class="btn btn-accent btn-lg">{{ section.settings.cta_text }}</a>
        {% if section.settings.secondary_cta_text != blank %}
          <a href="{{ section.settings.secondary_cta_url }}" class="btn btn-outline-white btn-lg">{{ section.settings.secondary_cta_text }}</a>
        {% endif %}
      </div>
    </div>
  </div>
  <div class="hero-badge">
    <span>{{ section.settings.badge_text }}</span>
  </div>
</section>

{% schema %}
{
  "name": "Hero",
  "settings": [
    { "type": "image_picker",  "id": "image",              "label": "Background image" },
    { "type": "text",          "id": "eyebrow",            "label": "Eyebrow text",    "default": "Premium Pet Care" },
    { "type": "text",          "id": "heading",            "label": "Heading",         "default": "Every Pet Deserves the Very Best" },
    { "type": "textarea",      "id": "subheading",         "label": "Subheading",      "default": "Luxury grooming tools and accessories crafted for your pet." },
    { "type": "text",          "id": "cta_text",           "label": "CTA text",        "default": "Shop Collection" },
    { "type": "url",           "id": "cta_url",            "label": "CTA link" },
    { "type": "text",          "id": "secondary_cta_text", "label": "Secondary CTA",   "default": "Our Story" },
    { "type": "url",           "id": "secondary_cta_url",  "label": "Secondary link" },
    { "type": "text",          "id": "badge_text",         "label": "Badge text",      "default": "Free Shipping Over $50" }
  ],
  "presets": [{ "name": "Hero" }]
}
{% endschema %}
"""

BRAND = r"""<section class="brand-story section">
  <div class="container">
    <div class="brand-story-grid">
      <div class="brand-story-image">
        {% if section.settings.image %}
          <img src="{{ section.settings.image | img_url: '800x' }}" alt="{{ section.settings.image.alt | escape }}" loading="lazy">
        {% else %}
          {{ 'lifestyle-1' | placeholder_svg_tag: 'placeholder-svg' }}
        {% endif %}
      </div>
      <div class="brand-story-content">
        <span class="label">{{ section.settings.eyebrow }}</span>
        <h2>{{ section.settings.heading }}</h2>
        <p>{{ section.settings.text_1 }}</p>
        <p>{{ section.settings.text_2 }}</p>
        <div class="brand-story-stats">
          {% for block in section.blocks %}
            <div class="stat-item" {{ block.shopify_attributes }}>
              <div class="stat-number">{{ block.settings.number }}</div>
              <div class="stat-label">{{ block.settings.label }}</div>
            </div>
          {% endfor %}
        </div>
        <a href="{{ section.settings.cta_url }}" class="btn btn-accent btn-lg">{{ section.settings.cta_text }}</a>
      </div>
    </div>
  </div>
</section>

{% schema %}
{
  "name": "Brand Story",
  "blocks": [
    {
      "type": "stat",
      "name": "Stat",
      "settings": [
        { "type": "text", "id": "number", "label": "Number", "default": "10k+" },
        { "type": "text", "id": "label",  "label": "Label",  "default": "Happy Pets" }
      ]
    }
  ],
  "settings": [
    { "type": "image_picker", "id": "image",    "label": "Image" },
    { "type": "text",         "id": "eyebrow",  "label": "Eyebrow",   "default": "Our Story" },
    { "type": "text",         "id": "heading",  "label": "Heading",   "default": "Born From a Love of Animals" },
    { "type": "textarea",     "id": "text_1",   "label": "Paragraph 1", "default": "We believe every pet deserves products that are thoughtfully made, safe, effective, and beautiful." },
    { "type": "textarea",     "id": "text_2",   "label": "Paragraph 2", "default": "Every product is vetted by veterinarians and tested by real pet owners before it reaches your door." },
    { "type": "text",         "id": "cta_text", "label": "CTA text",  "default": "Learn More" },
    { "type": "url",          "id": "cta_url",  "label": "CTA link" }
  ],
  "presets": [{
    "name": "Brand Story",
    "blocks": [
      { "type": "stat", "settings": { "number": "50k+", "label": "Happy Customers" } },
      { "type": "stat", "settings": { "number": "4.9",  "label": "Average Rating"  } },
      { "type": "stat", "settings": { "number": "100%", "label": "Satisfaction"    } }
    ]
  }]
}
{% endschema %}
"""

INDEX = {
    "sections": {
        "hero": { "type": "hero", "settings": {} },
        "value-props": {
            "type": "value-props", "settings": {},
            "blocks": {
                "b1": { "type": "prop", "settings": { "icon": "🚚", "title": "Free Shipping",     "text": "On all orders over $50" } },
                "b2": { "type": "prop", "settings": { "icon": "🛡️", "title": "Quality Guarantee", "text": "30-day hassle-free returns" } },
                "b3": { "type": "prop", "settings": { "icon": "🐾", "title": "Vet Recommended",   "text": "Safe for all breeds and sizes" } },
                "b4": { "type": "prop", "settings": { "icon": "💬", "title": "Expert Support",    "text": "7 days a week, 24 hours" } }
            },
            "block_order": ["b1","b2","b3","b4"]
        },
        "featured": {
            "type": "featured-collection",
            "settings": { "eyebrow": "Best Sellers", "heading": "Crafted for Happy Pets", "subheading": "Premium grooming tools your pet will love." }
        },
        "story": {
            "type": "brand-story", "settings": {},
            "blocks": {
                "s1": { "type": "stat", "settings": { "number": "50k+", "label": "Happy Customers" } },
                "s2": { "type": "stat", "settings": { "number": "4.9",  "label": "Average Rating"  } },
                "s3": { "type": "stat", "settings": { "number": "100%", "label": "Satisfaction"    } }
            },
            "block_order": ["s1","s2","s3"]
        },
        "testimonials": {
            "type": "testimonials", "settings": {},
            "blocks": {
                "t1": { "type": "review", "settings": { "text": "My cat absolutely loves the self-cleaning comb! She used to hate grooming but now purrs the whole time.", "name": "Sarah M.", "meta": "Cat mom of 2 · Verified buyer" } },
                "t2": { "type": "review", "settings": { "text": "The Flexi Freedom leash is a game changer. Perfect retraction and my dog loves the extra freedom on walks.", "name": "James R.", "meta": "Dog dad · Verified buyer" } },
                "t3": { "type": "review", "settings": { "text": "Fast shipping, beautiful packaging, and my pup's coat has never looked shinier. Ordering again!", "name": "Priya K.", "meta": "Golden Retriever owner · Verified buyer" } }
            },
            "block_order": ["t1","t2","t3"]
        },
        "newsletter": { "type": "newsletter", "settings": {} }
    },
    "order": ["hero","value-props","featured","story","testimonials","newsletter"]
}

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
        print(f'  ERR {key}: {e.code} {e.read().decode()[:300]}')

upload('sections/hero.liquid',         HERO)
upload('sections/brand-story.liquid',  BRAND)
upload('templates/index.json',         json.dumps(INDEX, indent=2))
print('Done.')
