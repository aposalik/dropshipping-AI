#!/usr/bin/env python3
"""Pawsy Palais - Luxury Pet Boutique Shopify Theme Builder"""
import os, zipfile, shutil, json

THEME_DIR = r"C:\Users\PC\.openclaw\workspace\Dropshipping-AI\panel\user-themes\pawsy-palais"
ZIP_PATH  = r"C:\Users\PC\.openclaw\workspace\Dropshipping-AI\panel\user-themes\pawsy-palais.zip"

if os.path.exists(THEME_DIR): shutil.rmtree(THEME_DIR)
if os.path.exists(ZIP_PATH):  os.remove(ZIP_PATH)

def w(path, content):
    p = os.path.join(THEME_DIR, path.replace('/', os.sep))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(content)
    print(f"  + {path}")

print("Building Pawsy Palais theme...")

# ─────────────────────────────────────────────────────────────────
# ASSETS / THEME.CSS
# ─────────────────────────────────────────────────────────────────
w("assets/theme.css", """
/* ====================================================
   PAWSY PALAIS — Luxury Pet Boutique Theme
   Pa'lais Design System Adaptation
   ==================================================== */

@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,600;0,700;1,400&family=DM+Sans:opsz,wght@9..40,300;9..40,400;9..40,500;9..40,600&display=swap');

:root {
  --bg:          #FAFAF5;
  --bg-alt:      #F3EFE6;
  --bg-dark:     #1C2B1C;
  --primary:     #1C2B1C;
  --accent:      #C4A96B;
  --accent-light:#E8D9B5;
  --text:        #1A1A1A;
  --text-muted:  #7A7A7A;
  --text-light:  #B0A898;
  --border:      #E5E0D8;
  --white:       #FFFFFF;
  --danger:      #C0392B;
  --success:     #27AE60;

  --font-head:   'Playfair Display', Georgia, serif;
  --font-body:   'DM Sans', system-ui, -apple-system, sans-serif;

  --max-w:       1280px;
  --max-w-sm:    900px;
  --gap:         24px;
  --radius:      6px;
  --radius-lg:   12px;
  --shadow:      0 2px 20px rgba(28,43,28,0.08);
  --shadow-lg:   0 8px 40px rgba(28,43,28,0.14);
  --transition:  all 0.25s ease;
}

/* ─── RESET ─── */
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html { scroll-behavior: smooth; }
body {
  font-family: var(--font-body);
  background: var(--bg);
  color: var(--text);
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
img { display: block; max-width: 100%; height: auto; }
a { text-decoration: none; color: inherit; }
button { cursor: pointer; font-family: inherit; }
ul { list-style: none; }

/* ─── TYPOGRAPHY ─── */
h1, h2, h3, h4, h5 { font-family: var(--font-head); line-height: 1.2; }
h1 { font-size: clamp(2.2rem, 4vw, 3.8rem); font-weight: 700; }
h2 { font-size: clamp(1.6rem, 3vw, 2.6rem); font-weight: 600; }
h3 { font-size: clamp(1.15rem, 2vw, 1.5rem); font-weight: 600; }
p  { font-size: 1rem; color: var(--text-muted); }

/* ─── UTILITIES ─── */
.container   { width: 100%; max-width: var(--max-w); margin: 0 auto; padding: 0 32px; }
.container-sm{ width: 100%; max-width: var(--max-w-sm); margin: 0 auto; padding: 0 32px; }
.text-center { text-align: center; }
.section     { padding: 80px 0; }
.section-sm  { padding: 48px 0; }
.label       { font-size: 0.7rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--accent); }
.divider     { width: 48px; height: 2px; background: var(--accent); margin: 16px auto; }

/* ─── BUTTONS ─── */
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 14px 32px; border-radius: var(--radius);
  font-family: var(--font-body); font-size: 0.875rem; font-weight: 600;
  letter-spacing: 0.04em; transition: var(--transition); border: 2px solid transparent;
  white-space: nowrap;
}
.btn-primary {
  background: var(--primary); color: var(--white); border-color: var(--primary);
}
.btn-primary:hover {
  background: #2a4028; border-color: #2a4028; transform: translateY(-1px);
  box-shadow: 0 4px 16px rgba(28,43,28,0.25);
}
.btn-accent {
  background: var(--accent); color: var(--white); border-color: var(--accent);
}
.btn-accent:hover { background: #b09258; border-color: #b09258; transform: translateY(-1px); }
.btn-outline {
  background: transparent; color: var(--primary); border-color: var(--primary);
}
.btn-outline:hover { background: var(--primary); color: var(--white); }
.btn-outline-white {
  background: transparent; color: var(--white); border-color: rgba(255,255,255,0.6);
}
.btn-outline-white:hover { background: var(--white); color: var(--primary); }
.btn-lg { padding: 17px 44px; font-size: 1rem; }
.btn-sm { padding: 10px 20px; font-size: 0.8rem; }
.btn-full { width: 100%; }

/* ─── ANNOUNCEMENT BAR ─── */
.announcement-bar {
  background: var(--primary);
  color: var(--white);
  text-align: center;
  padding: 10px 16px;
  font-size: 0.8rem;
  letter-spacing: 0.06em;
  font-weight: 500;
}
.announcement-bar a { color: var(--accent-light); text-decoration: underline; }

/* ─── HEADER ─── */
.site-header {
  position: sticky; top: 0; z-index: 100;
  background: rgba(250,250,245,0.95);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
  transition: box-shadow 0.3s ease;
}
.site-header.scrolled { box-shadow: var(--shadow); }
.header-inner {
  display: flex; align-items: center; justify-content: space-between;
  height: 70px; gap: 32px;
}
.header-logo {
  font-family: var(--font-head); font-size: 1.5rem; font-weight: 700;
  color: var(--primary); letter-spacing: -0.02em; flex-shrink: 0;
}
.header-logo span { color: var(--accent); }
.header-nav { display: flex; align-items: center; gap: 4px; }
.header-nav a {
  padding: 8px 14px; border-radius: var(--radius);
  font-size: 0.875rem; font-weight: 500; color: var(--text-muted);
  transition: var(--transition); position: relative;
}
.header-nav a:hover, .header-nav a.active { color: var(--primary); }
.header-nav a::after {
  content: ''; position: absolute; bottom: 2px; left: 14px; right: 14px;
  height: 1.5px; background: var(--accent); transform: scaleX(0);
  transition: transform 0.2s ease; transform-origin: center;
}
.header-nav a:hover::after, .header-nav a.active::after { transform: scaleX(1); }
.header-actions { display: flex; align-items: center; gap: 12px; flex-shrink: 0; }
.header-icon-btn {
  width: 40px; height: 40px; border: none; background: none;
  display: flex; align-items: center; justify-content: center;
  border-radius: var(--radius); transition: var(--transition); position: relative;
  color: var(--text);
}
.header-icon-btn:hover { background: var(--bg-alt); color: var(--primary); }
.cart-count {
  position: absolute; top: 4px; right: 4px;
  width: 17px; height: 17px; border-radius: 50%;
  background: var(--accent); color: var(--white);
  font-size: 0.6rem; font-weight: 700; display: flex; align-items: center; justify-content: center;
}
.mobile-menu-btn { display: none; }
@media (max-width: 768px) {
  .header-nav { display: none; }
  .mobile-menu-btn { display: flex; }
}

/* ─── MOBILE MENU ─── */
.mobile-nav {
  display: none; position: fixed; inset: 0; z-index: 200;
  background: var(--bg); padding: 80px 32px 32px;
  flex-direction: column; gap: 8px;
}
.mobile-nav.open { display: flex; }
.mobile-nav a { font-size: 1.2rem; font-family: var(--font-head); padding: 14px 0; border-bottom: 1px solid var(--border); }
.mobile-nav-close {
  position: absolute; top: 20px; right: 20px;
  width: 44px; height: 44px; border: none; background: var(--bg-alt);
  border-radius: var(--radius); font-size: 1.2rem; display: flex; align-items: center; justify-content: center;
}

/* ─── HERO ─── */
.hero {
  position: relative; min-height: 90vh; display: flex; align-items: center;
  overflow: hidden;
}
.hero-bg {
  position: absolute; inset: 0; z-index: 0;
  background: linear-gradient(135deg, #1C2B1C 0%, #2E4A2E 40%, #3D5C3A 70%, #4A6B45 100%);
}
.hero-bg img {
  width: 100%; height: 100%; object-fit: cover; opacity: 0.35;
}
.hero-overlay {
  position: absolute; inset: 0; z-index: 1;
  background: linear-gradient(to right, rgba(28,43,28,0.85) 50%, rgba(28,43,28,0.2) 100%);
}
.hero-content {
  position: relative; z-index: 2;
  max-width: 620px; padding: 80px 0;
}
.hero-content .label { color: var(--accent-light); margin-bottom: 16px; display: block; }
.hero-content h1 { color: var(--white); margin-bottom: 20px; }
.hero-content h1 em { font-style: italic; color: var(--accent-light); }
.hero-content p { color: rgba(255,255,255,0.75); font-size: 1.1rem; margin-bottom: 36px; max-width: 480px; }
.hero-actions { display: flex; gap: 14px; flex-wrap: wrap; }
.hero-badge {
  position: absolute; right: 60px; top: 50%; transform: translateY(-50%);
  width: 140px; height: 140px; border-radius: 50%;
  background: var(--accent); display: flex; align-items: center; justify-content: center;
  text-align: center; padding: 16px; z-index: 2;
}
.hero-badge span { font-family: var(--font-head); font-size: 0.9rem; font-weight: 700; color: var(--white); line-height: 1.3; }
@media (max-width: 900px) { .hero-badge { display: none; } }
@media (max-width: 600px) {
  .hero { min-height: 80vh; }
  .hero-content { padding: 60px 0; }
  .hero-actions { flex-direction: column; }
  .hero-actions .btn { width: 100%; justify-content: center; }
}

/* ─── VALUE PROPS ─── */
.value-props { background: var(--white); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
.value-props-grid {
  display: grid; grid-template-columns: repeat(4, 1fr);
  gap: 0;
}
.value-prop {
  padding: 36px 28px; text-align: center;
  border-right: 1px solid var(--border); transition: background 0.2s;
}
.value-prop:last-child { border-right: none; }
.value-prop:hover { background: var(--bg); }
.value-prop-icon { font-size: 2rem; margin-bottom: 14px; display: block; }
.value-prop h4 { font-family: var(--font-body); font-size: 0.9rem; font-weight: 600; color: var(--text); margin-bottom: 6px; }
.value-prop p { font-size: 0.8rem; color: var(--text-muted); }
@media (max-width: 768px) {
  .value-props-grid { grid-template-columns: repeat(2, 1fr); }
  .value-prop:nth-child(2) { border-right: none; }
  .value-prop:nth-child(1), .value-prop:nth-child(2) { border-bottom: 1px solid var(--border); }
}
@media (max-width: 480px) {
  .value-props-grid { grid-template-columns: 1fr; }
  .value-prop { border-right: none; border-bottom: 1px solid var(--border); }
}

/* ─── SECTION HEADER ─── */
.section-header { margin-bottom: 48px; }
.section-header.center { text-align: center; }
.section-header h2 { margin-bottom: 14px; }
.section-header p { font-size: 1rem; max-width: 520px; }
.section-header.center p { margin: 0 auto; }
.section-header .label { margin-bottom: 10px; display: block; }

/* ─── PRODUCT GRID ─── */
.product-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(270px, 1fr));
  gap: var(--gap);
}
.product-card {
  background: var(--white); border-radius: var(--radius-lg);
  border: 1px solid var(--border); overflow: hidden;
  transition: var(--transition); position: relative;
}
.product-card:hover { transform: translateY(-4px); box-shadow: var(--shadow-lg); border-color: var(--accent-light); }
.product-card-image {
  aspect-ratio: 1 / 1; overflow: hidden; position: relative;
  background: var(--bg-alt);
}
.product-card-image img { width: 100%; height: 100%; object-fit: cover; transition: transform 0.5s ease; }
.product-card:hover .product-card-image img { transform: scale(1.05); }
.product-card-badge {
  position: absolute; top: 14px; left: 14px;
  background: var(--accent); color: var(--white);
  font-size: 0.7rem; font-weight: 700; letter-spacing: 0.06em;
  padding: 4px 10px; border-radius: 99px; text-transform: uppercase;
}
.product-card-badge.sale { background: var(--danger); }
.product-card-wishlist {
  position: absolute; top: 12px; right: 12px;
  width: 36px; height: 36px; border-radius: 50%;
  background: var(--white); border: none;
  display: flex; align-items: center; justify-content: center;
  font-size: 1rem; box-shadow: 0 2px 8px rgba(0,0,0,0.1);
  transition: var(--transition); opacity: 0;
}
.product-card:hover .product-card-wishlist { opacity: 1; }
.product-card-wishlist:hover { background: var(--accent); color: var(--white); transform: scale(1.1); }
.product-card-body { padding: 18px; }
.product-card-vendor { font-size: 0.72rem; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-light); margin-bottom: 6px; }
.product-card-title { font-family: var(--font-head); font-size: 1rem; font-weight: 600; color: var(--text); margin-bottom: 10px; line-height: 1.35; }
.product-card-price { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.price-main  { font-size: 1.15rem; font-weight: 700; color: var(--primary); }
.price-compare { font-size: 0.9rem; color: var(--text-light); text-decoration: line-through; }
.price-saving { font-size: 0.75rem; font-weight: 600; color: var(--danger); background: rgba(192,57,43,0.08); padding: 2px 7px; border-radius: 4px; }
.product-card-actions { display: flex; gap: 8px; }
.product-card-actions .btn { flex: 1; padding: 11px 16px; font-size: 0.82rem; }

/* ─── FEATURED COLLECTION ─── */
.featured-collection { background: var(--bg); }
.view-all-wrap { text-align: center; margin-top: 44px; }

/* ─── BRAND STORY ─── */
.brand-story { background: var(--bg-dark); color: var(--white); }
.brand-story-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 80px; align-items: center; }
.brand-story-image { border-radius: var(--radius-lg); overflow: hidden; aspect-ratio: 4/5; }
.brand-story-image img { width: 100%; height: 100%; object-fit: cover; }
.brand-story-content .label { color: var(--accent-light); }
.brand-story-content h2 { color: var(--white); margin: 14px 0 20px; }
.brand-story-content p { color: rgba(255,255,255,0.7); margin-bottom: 16px; }
.brand-story-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin: 36px 0 40px; }
.stat-item { border-top: 1px solid rgba(255,255,255,0.15); padding-top: 20px; }
.stat-number { font-family: var(--font-head); font-size: 2rem; font-weight: 700; color: var(--accent); }
.stat-label  { font-size: 0.8rem; color: rgba(255,255,255,0.55); margin-top: 4px; }
@media (max-width: 900px) {
  .brand-story-grid { grid-template-columns: 1fr; gap: 40px; }
  .brand-story-image { aspect-ratio: 16/9; }
}

/* ─── TESTIMONIALS ─── */
.testimonials { background: var(--white); }
.testimonials-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--gap); }
.testimonial-card {
  background: var(--bg); border-radius: var(--radius-lg);
  padding: 28px; border: 1px solid var(--border);
  transition: var(--transition);
}
.testimonial-card:hover { box-shadow: var(--shadow); }
.testimonial-stars { color: var(--accent); font-size: 0.9rem; margin-bottom: 14px; letter-spacing: 2px; }
.testimonial-text { font-family: var(--font-head); font-style: italic; font-size: 1rem; color: var(--text); margin-bottom: 20px; line-height: 1.6; }
.testimonial-author { display: flex; align-items: center; gap: 12px; }
.testimonial-avatar {
  width: 42px; height: 42px; border-radius: 50%;
  background: var(--accent-light); display: flex; align-items: center; justify-content: center;
  font-family: var(--font-head); font-weight: 700; font-size: 1rem; color: var(--accent); flex-shrink: 0;
}
.testimonial-name { font-weight: 600; font-size: 0.875rem; color: var(--text); }
.testimonial-meta { font-size: 0.75rem; color: var(--text-light); }
@media (max-width: 900px) {
  .testimonials-grid { grid-template-columns: 1fr 1fr; }
  .testimonials-grid .testimonial-card:last-child { display: none; }
}
@media (max-width: 600px) { .testimonials-grid { grid-template-columns: 1fr; } }

/* ─── NEWSLETTER ─── */
.newsletter {
  background: var(--bg-alt); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border);
}
.newsletter-inner {
  max-width: 540px; margin: 0 auto; text-align: center;
}
.newsletter h2 { margin-bottom: 12px; }
.newsletter p { margin-bottom: 28px; }
.newsletter-form { display: flex; gap: 10px; }
.newsletter-input {
  flex: 1; padding: 14px 18px;
  background: var(--white); border: 1.5px solid var(--border); border-radius: var(--radius);
  font-family: var(--font-body); font-size: 0.9rem; color: var(--text);
  transition: border-color 0.2s;
}
.newsletter-input:focus { outline: none; border-color: var(--accent); }
.newsletter-input::placeholder { color: var(--text-light); }
@media (max-width: 520px) {
  .newsletter-form { flex-direction: column; }
  .newsletter-form .btn { width: 100%; }
}

/* ─── FOOTER ─── */
.site-footer { background: var(--primary); color: var(--white); padding: 64px 0 0; }
.footer-grid { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr; gap: 40px; margin-bottom: 48px; }
.footer-brand-logo { font-family: var(--font-head); font-size: 1.6rem; font-weight: 700; margin-bottom: 14px; }
.footer-brand-logo span { color: var(--accent); }
.footer-brand-desc { font-size: 0.875rem; color: rgba(255,255,255,0.55); line-height: 1.7; margin-bottom: 24px; max-width: 280px; }
.footer-socials { display: flex; gap: 10px; }
.footer-social-btn {
  width: 38px; height: 38px; border-radius: var(--radius);
  background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.12);
  display: flex; align-items: center; justify-content: center;
  font-size: 0.9rem; transition: var(--transition); color: rgba(255,255,255,0.6);
}
.footer-social-btn:hover { background: var(--accent); border-color: var(--accent); color: var(--white); }
.footer-col h5 { font-family: var(--font-body); font-size: 0.72rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: rgba(255,255,255,0.4); margin-bottom: 18px; }
.footer-col ul li { margin-bottom: 10px; }
.footer-col ul li a { font-size: 0.875rem; color: rgba(255,255,255,0.6); transition: color 0.2s; }
.footer-col ul li a:hover { color: var(--accent); }
.footer-bottom {
  border-top: 1px solid rgba(255,255,255,0.08);
  padding: 20px 0; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
}
.footer-bottom p { font-size: 0.8rem; color: rgba(255,255,255,0.35); }
.footer-payments { display: flex; gap: 8px; align-items: center; }
.payment-badge {
  background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.12);
  border-radius: 4px; padding: 3px 8px; font-size: 0.7rem; color: rgba(255,255,255,0.5); font-weight: 600;
}
@media (max-width: 900px) {
  .footer-grid { grid-template-columns: 1fr 1fr; }
  .footer-grid > div:first-child { grid-column: 1 / -1; }
}
@media (max-width: 520px) {
  .footer-grid { grid-template-columns: 1fr; }
  .footer-grid > div:first-child { grid-column: auto; }
}

/* ─── PRODUCT PAGE ─── */
.product-page { padding: 60px 0; }
.product-page-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 64px; align-items: start; }
.product-gallery { position: sticky; top: 90px; }
.product-gallery-main { border-radius: var(--radius-lg); overflow: hidden; aspect-ratio: 1/1; background: var(--bg-alt); margin-bottom: 12px; }
.product-gallery-main img { width: 100%; height: 100%; object-fit: cover; }
.product-gallery-thumbs { display: flex; gap: 8px; }
.gallery-thumb {
  width: 72px; height: 72px; border-radius: var(--radius); overflow: hidden;
  border: 2px solid var(--border); cursor: pointer; flex-shrink: 0; transition: var(--transition);
}
.gallery-thumb:hover, .gallery-thumb.active { border-color: var(--accent); }
.gallery-thumb img { width: 100%; height: 100%; object-fit: cover; }
.product-info { padding: 8px 0; }
.product-info .label { margin-bottom: 10px; display: block; }
.product-info h1 { font-size: clamp(1.6rem, 3vw, 2.2rem); margin-bottom: 16px; }
.product-rating { display: flex; align-items: center; gap: 10px; margin-bottom: 20px; }
.product-rating .stars { color: var(--accent); font-size: 0.9rem; }
.product-rating .count { font-size: 0.85rem; color: var(--text-muted); }
.product-price-row { display: flex; align-items: center; gap: 16px; margin-bottom: 24px; padding: 20px; background: var(--bg-alt); border-radius: var(--radius); }
.product-price-main { font-family: var(--font-head); font-size: 2rem; font-weight: 700; color: var(--primary); }
.product-price-compare { font-size: 1.1rem; color: var(--text-light); text-decoration: line-through; }
.product-price-save { font-size: 0.8rem; font-weight: 700; color: var(--danger); background: rgba(192,57,43,0.1); padding: 3px 10px; border-radius: 4px; }
.product-desc { font-size: 0.95rem; color: var(--text-muted); margin-bottom: 28px; line-height: 1.75; }
.product-variants { margin-bottom: 24px; }
.variant-label { font-size: 0.82rem; font-weight: 600; color: var(--text); margin-bottom: 10px; }
.variant-options { display: flex; gap: 8px; flex-wrap: wrap; }
.variant-btn {
  padding: 8px 18px; border-radius: var(--radius);
  border: 1.5px solid var(--border); background: var(--white);
  font-size: 0.85rem; font-weight: 500; color: var(--text); transition: var(--transition);
}
.variant-btn:hover, .variant-btn.active { border-color: var(--primary); background: var(--primary); color: var(--white); }
.product-qty { display: flex; align-items: center; gap: 0; margin-bottom: 20px; border: 1.5px solid var(--border); border-radius: var(--radius); width: fit-content; overflow: hidden; }
.qty-btn { width: 44px; height: 44px; border: none; background: var(--bg-alt); font-size: 1.1rem; font-weight: 600; transition: background 0.2s; }
.qty-btn:hover { background: var(--border); }
.qty-input { width: 60px; height: 44px; border: none; border-left: 1.5px solid var(--border); border-right: 1.5px solid var(--border); text-align: center; font-family: var(--font-body); font-size: 0.95rem; background: var(--white); }
.product-atc-row { display: flex; gap: 12px; margin-bottom: 24px; }
.product-atc-row .btn-primary { flex: 1; padding: 16px; font-size: 1rem; }
.product-atc-row .btn-outline { width: 52px; padding: 0; height: 52px; }
.product-meta { border-top: 1px solid var(--border); padding-top: 20px; }
.product-meta-item { display: flex; align-items: center; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--border); font-size: 0.85rem; }
.product-meta-item span:first-child { font-size: 1.1rem; }
@media (max-width: 900px) {
  .product-page-grid { grid-template-columns: 1fr; gap: 40px; }
  .product-gallery { position: static; }
}

/* ─── COLLECTION PAGE ─── */
.collection-header {
  background: var(--bg-dark); padding: 60px 0; text-align: center; margin-bottom: 48px;
}
.collection-header h1 { color: var(--white); margin-bottom: 10px; }
.collection-header p { color: rgba(255,255,255,0.55); max-width: 480px; margin: 0 auto; }
.collection-filters { display: flex; align-items: center; justify-content: space-between; margin-bottom: 28px; flex-wrap: wrap; gap: 12px; }
.filter-count { font-size: 0.875rem; color: var(--text-muted); }
.filter-sort { padding: 10px 16px; border: 1.5px solid var(--border); border-radius: var(--radius); font-family: var(--font-body); font-size: 0.875rem; background: var(--white); color: var(--text); }

/* ─── CART PAGE ─── */
.cart-page { padding: 60px 0; }
.cart-grid { display: grid; grid-template-columns: 1fr 380px; gap: 40px; align-items: start; }
.cart-title { font-size: clamp(1.5rem, 2.5vw, 2rem); margin-bottom: 32px; }
.cart-item { display: flex; gap: 20px; padding: 24px 0; border-bottom: 1px solid var(--border); }
.cart-item-img { width: 100px; height: 100px; border-radius: var(--radius); overflow: hidden; background: var(--bg-alt); flex-shrink: 0; }
.cart-item-img img { width: 100%; height: 100%; object-fit: cover; }
.cart-item-info { flex: 1; }
.cart-item-name { font-family: var(--font-head); font-size: 1rem; margin-bottom: 6px; }
.cart-item-variant { font-size: 0.8rem; color: var(--text-light); margin-bottom: 12px; }
.cart-item-price { font-weight: 700; color: var(--primary); font-size: 1.05rem; }
.cart-summary {
  background: var(--white); border: 1px solid var(--border); border-radius: var(--radius-lg);
  padding: 28px; position: sticky; top: 90px;
}
.cart-summary h3 { margin-bottom: 20px; font-size: 1.1rem; }
.cart-summary-row { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border); font-size: 0.9rem; }
.cart-summary-row.total { font-weight: 700; font-size: 1.1rem; color: var(--primary); border-bottom: none; padding-top: 16px; }
.cart-summary .btn { margin-top: 20px; }
@media (max-width: 900px) { .cart-grid { grid-template-columns: 1fr; } }

/* ─── 404 PAGE ─── */
.not-found { min-height: 60vh; display: flex; align-items: center; justify-content: center; text-align: center; }
.not-found-number { font-family: var(--font-head); font-size: 8rem; font-weight: 700; color: var(--accent-light); line-height: 1; margin-bottom: 16px; }
.not-found h2 { margin-bottom: 12px; }
.not-found p { margin-bottom: 32px; }

/* ─── CART DRAWER ─── */
.cart-drawer-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 300;
  opacity: 0; pointer-events: none; transition: opacity 0.3s;
}
.cart-drawer-overlay.open { opacity: 1; pointer-events: all; }
.cart-drawer {
  position: fixed; right: 0; top: 0; bottom: 0; width: 420px; max-width: 100%;
  background: var(--bg); z-index: 301; padding: 28px;
  transform: translateX(100%); transition: transform 0.35s cubic-bezier(0.4,0,0.2,1);
  display: flex; flex-direction: column; overflow-y: auto;
}
.cart-drawer.open { transform: translateX(0); }
.cart-drawer-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 28px; }
.cart-drawer-header h3 { font-size: 1.1rem; }
.cart-drawer-close { background: none; border: none; font-size: 1.4rem; color: var(--text-muted); padding: 4px; }
.cart-drawer-empty { flex: 1; display: flex; align-items: center; justify-content: center; flex-direction: column; gap: 16px; color: var(--text-muted); font-size: 0.9rem; }
.cart-drawer-empty .icon { font-size: 3rem; opacity: 0.3; }
.cart-drawer-footer { margin-top: auto; padding-top: 20px; border-top: 1px solid var(--border); }
.cart-drawer-total { display: flex; justify-content: space-between; font-weight: 700; font-size: 1.1rem; margin-bottom: 16px; }

/* ─── BREADCRUMB ─── */
.breadcrumb { padding: 16px 0; font-size: 0.82rem; color: var(--text-muted); }
.breadcrumb a { color: var(--text-muted); transition: color 0.2s; }
.breadcrumb a:hover { color: var(--primary); }
.breadcrumb span { margin: 0 8px; opacity: 0.5; }

/* ─── TOAST ─── */
.toast {
  position: fixed; bottom: 24px; right: 24px; z-index: 500;
  background: var(--primary); color: var(--white);
  padding: 14px 22px; border-radius: var(--radius); font-size: 0.875rem; font-weight: 500;
  box-shadow: var(--shadow-lg); transform: translateY(100px); opacity: 0;
  transition: all 0.3s cubic-bezier(0.4,0,0.2,1); pointer-events: none;
}
.toast.show { transform: translateY(0); opacity: 1; }
.toast.success::before { content: '✓  '; color: var(--accent); }

/* ─── SCROLLBAR ─── */
::-webkit-scrollbar { width: 6px; }
::-webkit-scrollbar-track { background: var(--bg-alt); }
::-webkit-scrollbar-thumb { background: var(--border); border-radius: 99px; }
::-webkit-scrollbar-thumb:hover { background: var(--accent); }
""")

# ─────────────────────────────────────────────────────────────────
# ASSETS / THEME.JS
# ─────────────────────────────────────────────────────────────────
w("assets/theme.js", """
// Pawsy Palais Theme JS

document.addEventListener('DOMContentLoaded', function() {

  // ─── HEADER SCROLL ───
  const header = document.querySelector('.site-header');
  if (header) {
    window.addEventListener('scroll', () => {
      header.classList.toggle('scrolled', window.scrollY > 10);
    });
  }

  // ─── MOBILE MENU ───
  const mobileBtn = document.querySelector('.mobile-menu-btn');
  const mobileNav = document.querySelector('.mobile-nav');
  const mobileClose = document.querySelector('.mobile-nav-close');
  if (mobileBtn && mobileNav) {
    mobileBtn.addEventListener('click', () => mobileNav.classList.add('open'));
    if (mobileClose) mobileClose.addEventListener('click', () => mobileNav.classList.remove('open'));
  }

  // ─── CART DRAWER ───
  const cartOverlay = document.querySelector('.cart-drawer-overlay');
  const cartDrawer  = document.querySelector('.cart-drawer');
  const cartClose   = document.querySelector('.cart-drawer-close');
  const cartTriggers = document.querySelectorAll('[data-open-cart]');
  function openCart()  { cartOverlay?.classList.add('open'); cartDrawer?.classList.add('open'); document.body.style.overflow = 'hidden'; }
  function closeCart() { cartOverlay?.classList.remove('open'); cartDrawer?.classList.remove('open'); document.body.style.overflow = ''; }
  cartTriggers.forEach(t => t.addEventListener('click', openCart));
  cartOverlay?.addEventListener('click', closeCart);
  cartClose?.addEventListener('click', closeCart);

  // ─── QTY BUTTONS ───
  document.querySelectorAll('.qty-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = btn.parentElement.querySelector('.qty-input');
      if (!input) return;
      let val = parseInt(input.value) || 1;
      if (btn.dataset.action === 'dec') val = Math.max(1, val - 1);
      else val = val + 1;
      input.value = val;
    });
  });

  // ─── GALLERY THUMBS ───
  document.querySelectorAll('.gallery-thumb').forEach(thumb => {
    thumb.addEventListener('click', () => {
      const src = thumb.querySelector('img')?.src;
      if (!src) return;
      const main = document.querySelector('.product-gallery-main img');
      if (main) main.src = src;
      document.querySelectorAll('.gallery-thumb').forEach(t => t.classList.remove('active'));
      thumb.classList.add('active');
    });
  });

  // ─── TOAST ───
  window.showToast = function(msg, type = 'success') {
    let toast = document.querySelector('.toast');
    if (!toast) { toast = document.createElement('div'); toast.className = 'toast'; document.body.appendChild(toast); }
    toast.className = 'toast ' + type;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 3000);
  };

  // ─── ADD TO CART ───
  document.querySelectorAll('.btn-add-to-cart').forEach(btn => {
    btn.addEventListener('click', async function(e) {
      e.preventDefault();
      const variantId = this.dataset.variantId;
      const qty = parseInt(document.querySelector('.qty-input')?.value || '1');
      if (!variantId) return;
      btn.textContent = 'Adding...';
      btn.disabled = true;
      try {
        const res = await fetch('/cart/add.js', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: variantId, quantity: qty })
        });
        if (res.ok) {
          window.showToast('Added to cart!');
          updateCartCount();
          openCart();
        }
      } catch(err) { window.showToast('Error adding to cart', 'error'); }
      finally { btn.textContent = 'Add to Cart'; btn.disabled = false; }
    });
  });

  // ─── CART COUNT ───
  async function updateCartCount() {
    try {
      const res = await fetch('/cart.js');
      const cart = await res.json();
      document.querySelectorAll('.cart-count').forEach(el => {
        el.textContent = cart.item_count;
        el.style.display = cart.item_count > 0 ? 'flex' : 'none';
      });
    } catch {}
  }
  updateCartCount();

  // ─── NEWSLETTER ───
  const newsletterForm = document.querySelector('.newsletter-form');
  if (newsletterForm) {
    newsletterForm.addEventListener('submit', function(e) {
      e.preventDefault();
      const email = this.querySelector('input[type=email]')?.value;
      if (email) window.showToast('Thanks for subscribing!');
      this.reset();
    });
  }

  // ─── VARIANT SELECTION ───
  document.querySelectorAll('.variant-btn').forEach(btn => {
    btn.addEventListener('click', function() {
      const group = this.closest('.variant-options');
      group?.querySelectorAll('.variant-btn').forEach(b => b.classList.remove('active'));
      this.classList.add('active');
      const addToCart = document.querySelector('.btn-add-to-cart');
      if (addToCart && this.dataset.variantId) {
        addToCart.dataset.variantId = this.dataset.variantId;
      }
    });
  });

});
""")

# ─────────────────────────────────────────────────────────────────
# LAYOUT / THEME.LIQUID
# ─────────────────────────────────────────────────────────────────
w("layout/theme.liquid", """<!doctype html>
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

  <div class="mobile-nav">
    <button class="mobile-nav-close">✕</button>
    <a href="/">Home</a>
    <a href="/collections/all">Shop All</a>
    <a href="/collections/cat-grooming">Cat Grooming</a>
    <a href="/collections/dog-accessories">Dog Accessories</a>
    <a href="/pages/about">About</a>
    <a href="/pages/contact">Contact</a>
  </div>

  <div class="cart-drawer-overlay"></div>
  <div class="cart-drawer">
    <div class="cart-drawer-header">
      <h3>Your Cart</h3>
      <button class="cart-drawer-close">✕</button>
    </div>
    <div class="cart-drawer-empty">
      <span class="icon">🛒</span>
      <p>Your cart is empty</p>
      <a href="/collections/all" class="btn btn-primary btn-sm">Shop Now</a>
    </div>
    <div class="cart-drawer-footer">
      <div class="cart-drawer-total"><span>Total</span><span>$0.00</span></div>
      <a href="/cart" class="btn btn-primary btn-full">View Cart & Checkout</a>
    </div>
  </div>

  <main id="main-content">
    {{ content_for_layout }}
  </main>

  {% section 'footer' %}

  <div class="toast"></div>
  <script src="{{ 'theme.js' | asset_url }}" defer></script>
</body>
</html>
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / ANNOUNCEMENT-BAR.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/announcement-bar.liquid", """<div class="announcement-bar">
  {{ section.settings.text }}
</div>

{% schema %}
{
  "name": "Announcement Bar",
  "settings": [
    { "type": "text", "id": "text", "label": "Text", "default": "🐾 Free shipping on orders over $50 — Shop the new arrivals" }
  ]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / HEADER.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/header.liquid", """<header class="site-header">
  <div class="container">
    <div class="header-inner">
      <a href="/" class="header-logo">
        {{ section.settings.logo_text | default: shop.name | split: ' ' | first }}<span>{{ section.settings.logo_accent | default: '.' }}</span>
      </a>
      <nav class="header-nav">
        <a href="/" {% if request.path == '/' %}class="active"{% endif %}>Home</a>
        <a href="/collections/all">Shop All</a>
        <a href="/collections/cat-grooming">Cat Grooming</a>
        <a href="/collections/dog-accessories">Dog Accessories</a>
        <a href="/pages/about">About</a>
      </nav>
      <div class="header-actions">
        <button class="header-icon-btn" aria-label="Search">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
        </button>
        <button class="header-icon-btn" data-open-cart aria-label="Cart">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
          <span class="cart-count" style="display:none">0</span>
        </button>
        <button class="header-icon-btn mobile-menu-btn" aria-label="Menu">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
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
    { "type": "text", "id": "logo_accent", "label": "Logo accent character", "default": "." }
  ]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / HERO.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/hero.liquid", """<section class="hero">
  <div class="hero-bg">
    {% if section.settings.image %}
      <img src="{{ section.settings.image | img_url: '1920x' }}" alt="{{ section.settings.image.alt | escape }}" loading="eager">
    {% else %}
      {%- comment -%} Gradient fallback — upload your hero image in the theme editor {%- endcomment -%}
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
    { "type": "textarea",      "id": "subheading",         "label": "Subheading",      "default": "Luxury grooming tools and accessories crafted with your pet's happiness in mind." },
    { "type": "text",          "id": "cta_text",           "label": "CTA text",        "default": "Shop Collection" },
    { "type": "url",           "id": "cta_url",            "label": "CTA link",        "default": "/collections/all" },
    { "type": "text",          "id": "secondary_cta_text", "label": "Secondary CTA",   "default": "Our Story" },
    { "type": "url",           "id": "secondary_cta_url",  "label": "Secondary link",  "default": "/pages/about" },
    { "type": "text",          "id": "badge_text",         "label": "Badge text",      "default": "Free Shipping Over $50" }
  ],
  "presets": [{ "name": "Hero" }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / VALUE-PROPS.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/value-props.liquid", """<div class="value-props section-sm">
  <div class="container">
    <div class="value-props-grid">
      {% for block in section.blocks %}
        <div class="value-prop" {{ block.shopify_attributes }}>
          <span class="value-prop-icon">{{ block.settings.icon }}</span>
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
        { "type": "text", "id": "icon",  "label": "Emoji icon", "default": "🚚" },
        { "type": "text", "id": "title", "label": "Title",      "default": "Free Shipping" },
        { "type": "text", "id": "text",  "label": "Text",       "default": "On all orders over $50" }
      ]
    }
  ],
  "presets": [{
    "name": "Value Props",
    "blocks": [
      { "type": "prop", "settings": { "icon": "🚚", "title": "Free Shipping",      "text": "On all orders over $50" } },
      { "type": "prop", "settings": { "icon": "🛡️", "title": "Quality Guarantee",  "text": "30-day hassle-free returns" } },
      { "type": "prop", "settings": { "icon": "🐾", "title": "Vet Recommended",    "text": "Safe for all breeds & sizes" } },
      { "type": "prop", "settings": { "icon": "💬", "title": "Expert Support",     "text": "7 days a week, 24 hours" } }
    ]
  }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / FEATURED-COLLECTION.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/featured-collection.liquid", """<section class="featured-collection section">
  <div class="container">
    <div class="section-header center">
      <span class="label">{{ section.settings.eyebrow }}</span>
      <h2>{{ section.settings.heading }}</h2>
      <div class="divider"></div>
      <p>{{ section.settings.subheading }}</p>
    </div>

    {% assign collection = collections[section.settings.collection] %}
    {% if collection != blank %}
      <div class="product-grid">
        {% for product in collection.products limit: section.settings.products_limit %}
          {% render 'product-card', product: product %}
        {% endfor %}
      </div>
    {% else %}
      <div class="product-grid">
        {% for i in (1..4) %}
          <div class="product-card">
            <div class="product-card-image">
              {{ i | placeholder_svg_tag: 'placeholder-svg' }}
            </div>
            <div class="product-card-body">
              <div class="product-card-vendor">Pawsy Market</div>
              <div class="product-card-title">Sample Product {{ i }}</div>
              <div class="product-card-price"><span class="price-main">$29.99</span></div>
              <div class="product-card-actions">
                <a href="#" class="btn btn-primary">View Product</a>
              </div>
            </div>
          </div>
        {% endfor %}
      </div>
    {% endif %}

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
    { "type": "text",            "id": "eyebrow",        "label": "Eyebrow",      "default": "Our Collection" },
    { "type": "text",            "id": "heading",        "label": "Heading",      "default": "Crafted for Happy Pets" },
    { "type": "textarea",        "id": "subheading",     "label": "Subheading",   "default": "Premium grooming tools and accessories your pet will love." },
    { "type": "collection",      "id": "collection",     "label": "Collection" },
    { "type": "range",           "id": "products_limit", "label": "Products",     "min": 2, "max": 8, "step": 1, "default": 4 },
    { "type": "text",            "id": "cta_text",       "label": "Button text",  "default": "View All Products" },
    { "type": "url",             "id": "cta_url",        "label": "Button link",  "default": "/collections/all" }
  ],
  "presets": [{ "name": "Featured Collection" }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / BRAND-STORY.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/brand-story.liquid", """<section class="brand-story section">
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
    { "type": "textarea",     "id": "text_1",   "label": "Paragraph 1", "default": "We started Pawsy Market because we believe every pet deserves products that are thoughtfully made — safe, effective, and beautiful." },
    { "type": "textarea",     "id": "text_2",   "label": "Paragraph 2", "default": "Every product in our collection is carefully vetted by veterinarians and tested by real pet owners before it reaches your door." },
    { "type": "text",         "id": "cta_text", "label": "CTA text",  "default": "Learn More" },
    { "type": "url",          "id": "cta_url",  "label": "CTA link",  "default": "/pages/about" }
  ],
  "presets": [{
    "name": "Brand Story",
    "blocks": [
      { "type": "stat", "settings": { "number": "50k+",  "label": "Happy Customers" } },
      { "type": "stat", "settings": { "number": "4.9★",  "label": "Average Rating" } },
      { "type": "stat", "settings": { "number": "100%",  "label": "Satisfaction" } }
    ]
  }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / TESTIMONIALS.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/testimonials.liquid", """<section class="testimonials section">
  <div class="container">
    <div class="section-header center">
      <span class="label">{{ section.settings.eyebrow }}</span>
      <h2>{{ section.settings.heading }}</h2>
      <div class="divider"></div>
    </div>
    <div class="testimonials-grid">
      {% for block in section.blocks %}
        <div class="testimonial-card" {{ block.shopify_attributes }}>
          <div class="testimonial-stars">★★★★★</div>
          <p class="testimonial-text">"{{ block.settings.text }}"</p>
          <div class="testimonial-author">
            <div class="testimonial-avatar">{{ block.settings.name | slice: 0 }}</div>
            <div>
              <div class="testimonial-name">{{ block.settings.name }}</div>
              <div class="testimonial-meta">{{ block.settings.meta }}</div>
            </div>
          </div>
        </div>
      {% endfor %}
    </div>
  </div>
</section>

{% schema %}
{
  "name": "Testimonials",
  "blocks": [
    {
      "type": "review",
      "name": "Review",
      "settings": [
        { "type": "textarea", "id": "text", "label": "Review text", "default": "My cat absolutely loves the grooming comb. It's gentle, effective, and she actually purrs during grooming now!" },
        { "type": "text",     "id": "name", "label": "Customer name", "default": "Sarah M." },
        { "type": "text",     "id": "meta", "label": "Details",       "default": "Cat mom of 2 · Verified buyer" }
      ]
    }
  ],
  "settings": [
    { "type": "text", "id": "eyebrow", "label": "Eyebrow", "default": "Reviews" },
    { "type": "text", "id": "heading", "label": "Heading", "default": "Pets & Owners Love Us" }
  ],
  "presets": [{
    "name": "Testimonials",
    "blocks": [
      { "type": "review", "settings": { "text": "My cat absolutely loves the self-cleaning comb! She used to hate grooming but now purrs the whole time. The quality is incredible.", "name": "Sarah M.", "meta": "Cat mom of 2 · Verified buyer" } },
      { "type": "review", "settings": { "text": "The Flexi Freedom leash is a game changer. Perfect retraction, super durable, and my dog loves the extra freedom it gives him on walks.", "name": "James R.", "meta": "Dog dad · Verified buyer" } },
      { "type": "review", "settings": { "text": "Fast shipping, beautiful packaging, and my pup's coat has never looked shinier. Will definitely be ordering again soon!", "name": "Priya K.", "meta": "Golden Retriever owner · Verified buyer" } }
    ]
  }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / NEWSLETTER.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/newsletter.liquid", """<section class="newsletter section">
  <div class="container">
    <div class="newsletter-inner">
      <span class="label">{{ section.settings.eyebrow }}</span>
      <h2>{{ section.settings.heading }}</h2>
      <p>{{ section.settings.subheading }}</p>
      {% form 'customer', class: 'newsletter-form' %}
        <input type="hidden" name="contact[tags]" value="newsletter">
        <input class="newsletter-input" type="email" name="contact[email]" placeholder="{{ section.settings.placeholder }}" required>
        <button type="submit" class="btn btn-primary">{{ section.settings.cta_text }}</button>
      {% endform %}
    </div>
  </div>
</section>

{% schema %}
{
  "name": "Newsletter",
  "settings": [
    { "type": "text",     "id": "eyebrow",     "label": "Eyebrow",     "default": "Stay in the Loop" },
    { "type": "text",     "id": "heading",     "label": "Heading",     "default": "Join the Pawsy Family" },
    { "type": "textarea", "id": "subheading",  "label": "Subheading",  "default": "Get exclusive deals, pet care tips, and new product alerts delivered to your inbox." },
    { "type": "text",     "id": "placeholder", "label": "Placeholder", "default": "Enter your email address" },
    { "type": "text",     "id": "cta_text",    "label": "Button text", "default": "Subscribe" }
  ],
  "presets": [{ "name": "Newsletter" }]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SECTIONS / FOOTER.LIQUID
# ─────────────────────────────────────────────────────────────────
w("sections/footer.liquid", """<footer class="site-footer">
  <div class="container">
    <div class="footer-grid">
      <div>
        <div class="footer-brand-logo">Pawsy<span>.</span></div>
        <p class="footer-brand-desc">{{ section.settings.description }}</p>
        <div class="footer-socials">
          {% if section.settings.instagram != blank %}<a href="{{ section.settings.instagram }}" class="footer-social-btn" aria-label="Instagram">IG</a>{% endif %}
          {% if section.settings.tiktok != blank %}<a href="{{ section.settings.tiktok }}" class="footer-social-btn" aria-label="TikTok">TT</a>{% endif %}
          {% if section.settings.facebook != blank %}<a href="{{ section.settings.facebook }}" class="footer-social-btn" aria-label="Facebook">FB</a>{% endif %}
          {% if section.settings.youtube != blank %}<a href="{{ section.settings.youtube }}" class="footer-social-btn" aria-label="YouTube">YT</a>{% endif %}
        </div>
      </div>
      <div class="footer-col">
        <h5>Shop</h5>
        <ul>
          <li><a href="/collections/all">All Products</a></li>
          <li><a href="/collections/cat-grooming">Cat Grooming</a></li>
          <li><a href="/collections/dog-accessories">Dog Accessories</a></li>
          <li><a href="/collections/new-arrivals">New Arrivals</a></li>
          <li><a href="/collections/sale">Sale</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h5>Help</h5>
        <ul>
          <li><a href="/pages/faq">FAQ</a></li>
          <li><a href="/pages/shipping">Shipping Info</a></li>
          <li><a href="/pages/returns">Returns</a></li>
          <li><a href="/pages/contact">Contact Us</a></li>
          <li><a href="/pages/track-order">Track Order</a></li>
        </ul>
      </div>
      <div class="footer-col">
        <h5>Company</h5>
        <ul>
          <li><a href="/pages/about">About Us</a></li>
          <li><a href="/blogs/news">Blog</a></li>
          <li><a href="/pages/privacy-policy">Privacy Policy</a></li>
          <li><a href="/pages/terms-of-service">Terms of Service</a></li>
        </ul>
      </div>
    </div>
    <div class="footer-bottom">
      <p>© {{ 'now' | date: "%Y" }} {{ shop.name }}. All rights reserved.</p>
      <div class="footer-payments">
        <span class="payment-badge">VISA</span>
        <span class="payment-badge">MC</span>
        <span class="payment-badge">AMEX</span>
        <span class="payment-badge">PayPal</span>
        <span class="payment-badge">Apple Pay</span>
      </div>
    </div>
  </div>
</footer>

{% schema %}
{
  "name": "Footer",
  "settings": [
    { "type": "textarea", "id": "description", "label": "Brand description", "default": "Premium grooming tools and accessories for cats, dogs, and every pet in between. Made with love." },
    { "type": "url",      "id": "instagram",   "label": "Instagram URL" },
    { "type": "url",      "id": "tiktok",      "label": "TikTok URL" },
    { "type": "url",      "id": "facebook",    "label": "Facebook URL" },
    { "type": "url",      "id": "youtube",     "label": "YouTube URL" }
  ]
}
{% endschema %}
""")

# ─────────────────────────────────────────────────────────────────
# SNIPPETS / PRODUCT-CARD.LIQUID
# ─────────────────────────────────────────────────────────────────
w("snippets/product-card.liquid", """<div class="product-card">
  <a href="{{ product.url }}" class="product-card-image">
    {% if product.featured_image %}
      <img src="{{ product.featured_image | img_url: '600x600', crop: 'center' }}" alt="{{ product.featured_image.alt | escape }}" loading="lazy">
    {% else %}
      {{ product.title | placeholder_svg_tag: 'placeholder-svg' }}
    {% endif %}
    {% if product.compare_at_price > product.price %}
      <span class="product-card-badge sale">Sale</span>
    {% elsif product.tags contains 'new' %}
      <span class="product-card-badge">New</span>
    {% endif %}
    <button class="product-card-wishlist" aria-label="Save to wishlist">♡</button>
  </a>
  <div class="product-card-body">
    <div class="product-card-vendor">{{ product.vendor }}</div>
    <a href="{{ product.url }}"><div class="product-card-title">{{ product.title }}</div></a>
    <div class="product-card-price">
      <span class="price-main">{{ product.price | money }}</span>
      {% if product.compare_at_price > product.price %}
        <span class="price-compare">{{ product.compare_at_price | money }}</span>
        {% assign saving = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price %}
        <span class="price-saving">-{{ saving }}%</span>
      {% endif %}
    </div>
    <div class="product-card-actions">
      <a href="{{ product.url }}" class="btn btn-outline">View</a>
      {% if product.available %}
        <button class="btn btn-primary btn-add-to-cart" data-variant-id="{{ product.selected_or_first_available_variant.id }}">Add to Cart</button>
      {% else %}
        <button class="btn btn-primary" disabled>Sold Out</button>
      {% endif %}
    </div>
  </div>
</div>
""")

# ─────────────────────────────────────────────────────────────────
# TEMPLATES / INDEX.JSON
# ─────────────────────────────────────────────────────────────────
index_json = {
  "sections": {
    "hero": { "type": "hero", "settings": {} },
    "value-props": { "type": "value-props", "settings": {},
      "blocks": {
        "b1": { "type": "prop", "settings": { "icon": "🚚", "title": "Free Shipping", "text": "On all orders over $50" } },
        "b2": { "type": "prop", "settings": { "icon": "🛡️", "title": "Quality Guarantee", "text": "30-day hassle-free returns" } },
        "b3": { "type": "prop", "settings": { "icon": "🐾", "title": "Vet Recommended", "text": "Safe for all breeds & sizes" } },
        "b4": { "type": "prop", "settings": { "icon": "💬", "title": "Expert Support", "text": "7 days a week, 24 hours" } }
      },
      "block_order": ["b1","b2","b3","b4"]
    },
    "featured": { "type": "featured-collection", "settings": { "eyebrow": "Best Sellers", "heading": "Crafted for Happy Pets", "subheading": "Premium grooming tools and accessories your pet will love." } },
    "story": { "type": "brand-story", "settings": {},
      "blocks": {
        "s1": { "type": "stat", "settings": { "number": "50k+", "label": "Happy Customers" } },
        "s2": { "type": "stat", "settings": { "number": "4.9★", "label": "Average Rating" } },
        "s3": { "type": "stat", "settings": { "number": "100%", "label": "Satisfaction" } }
      },
      "block_order": ["s1","s2","s3"]
    },
    "testimonials": { "type": "testimonials", "settings": {},
      "blocks": {
        "t1": { "type": "review", "settings": { "text": "My cat absolutely loves the self-cleaning comb! She used to hate grooming but now purrs the whole time.", "name": "Sarah M.", "meta": "Cat mom of 2 · Verified buyer" } },
        "t2": { "type": "review", "settings": { "text": "The Flexi Freedom leash is a game changer. Perfect retraction, super durable, and my dog loves the extra freedom.", "name": "James R.", "meta": "Dog dad · Verified buyer" } },
        "t3": { "type": "review", "settings": { "text": "Fast shipping, beautiful packaging, and my pup's coat has never looked shinier. Ordering again!", "name": "Priya K.", "meta": "Golden Retriever owner · Verified buyer" } }
      },
      "block_order": ["t1","t2","t3"]
    },
    "newsletter": { "type": "newsletter", "settings": {} }
  },
  "order": ["hero", "value-props", "featured", "story", "testimonials", "newsletter"]
}
w("templates/index.json", json.dumps(index_json, indent=2))

# ─────────────────────────────────────────────────────────────────
# TEMPLATES / PRODUCT.LIQUID
# ─────────────────────────────────────────────────────────────────
w("templates/product.liquid", """<div class="breadcrumb">
  <div class="container">
    <a href="/">Home</a><span>/</span>
    <a href="/collections/all">Shop</a><span>/</span>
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
            <img id="main-product-img" src="{{ product.featured_image | img_url: '1000x' }}" alt="{{ product.featured_image.alt | escape }}" loading="eager">
          {% endif %}
        </div>
        {% if product.images.size > 1 %}
          <div class="product-gallery-thumbs">
            {% for image in product.images limit: 5 %}
              <div class="gallery-thumb {% if forloop.first %}active{% endif %}">
                <img src="{{ image | img_url: '200x' }}" alt="{{ image.alt | escape }}" loading="lazy">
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
          <span class="stars">★★★★★</span>
          <span class="count">4.9 (128 reviews)</span>
        </div>

        <div class="product-price-row">
          <span class="product-price-main">{{ product.price | money }}</span>
          {% if product.compare_at_price > product.price %}
            <span class="product-price-compare">{{ product.compare_at_price | money }}</span>
            {% assign saving = product.compare_at_price | minus: product.price | times: 100 | divided_by: product.compare_at_price %}
            <span class="product-price-save">Save {{ saving }}%</span>
          {% endif %}
        </div>

        <p class="product-desc">{{ product.description }}</p>

        {% if product.variants.size > 1 %}
          <div class="product-variants">
            <div class="variant-label">
              {{ product.options.first }}:
              <strong id="selected-variant-label">{{ product.selected_or_first_available_variant.title }}</strong>
            </div>
            <div class="variant-options">
              {% for variant in product.variants %}
                <button class="variant-btn {% if forloop.first %}active{% endif %}"
                  data-variant-id="{{ variant.id }}" data-title="{{ variant.title }}">
                  {{ variant.title }}
                </button>
              {% endfor %}
            </div>
          </div>
        {% endif %}

        <div class="product-qty">
          <button class="qty-btn" data-action="dec">−</button>
          <input class="qty-input" type="number" value="1" min="1" max="99">
          <button class="qty-btn" data-action="inc">+</button>
        </div>

        <div class="product-atc-row">
          <button class="btn btn-primary btn-add-to-cart"
            data-variant-id="{{ product.selected_or_first_available_variant.id }}">
            {% if product.available %}Add to Cart{% else %}Sold Out{% endif %}
          </button>
          <button class="btn btn-outline" title="Add to wishlist">♡</button>
        </div>

        <div class="product-meta">
          <div class="product-meta-item"><span>🚚</span><span>Free shipping on orders over $50</span></div>
          <div class="product-meta-item"><span>🛡️</span><span>30-day money-back guarantee</span></div>
          <div class="product-meta-item"><span>🐾</span><span>Vet approved for all breeds and sizes</span></div>
          <div class="product-meta-item"><span>📦</span><span>Ships in 1–3 business days</span></div>
        </div>
      </div>
    </div>
  </div>
</div>
""")

# ─────────────────────────────────────────────────────────────────
# TEMPLATES / COLLECTION.LIQUID
# ─────────────────────────────────────────────────────────────────
w("templates/collection.liquid", """<div class="collection-header">
  <div class="container">
    <h1>{{ collection.title }}</h1>
    {% if collection.description != blank %}
      <p>{{ collection.description }}</p>
    {% endif %}
  </div>
</div>

<div class="section">
  <div class="container">
    <div class="collection-filters">
      <span class="filter-count">{{ collection.products_count }} products</span>
      <select class="filter-sort">
        <option value="manual">Featured</option>
        <option value="best-selling">Best Selling</option>
        <option value="price-ascending">Price: Low to High</option>
        <option value="price-descending">Price: High to Low</option>
        <option value="created-descending">Newest</option>
      </select>
    </div>
    <div class="product-grid">
      {% for product in collection.products %}
        {% render 'product-card', product: product %}
      {% endfor %}
    </div>
    {% if paginate.pages > 1 %}
      <div class="view-all-wrap" style="margin-top:40px">
        {{ paginate | default_pagination }}
      </div>
    {% endif %}
  </div>
</div>
""")

# ─────────────────────────────────────────────────────────────────
# TEMPLATES / CART.LIQUID
# ─────────────────────────────────────────────────────────────────
w("templates/cart.liquid", """<div class="cart-page">
  <div class="container">
    <h1 class="cart-title">Your Cart</h1>
    {% if cart.item_count == 0 %}
      <div style="text-align:center;padding:80px 0">
        <div style="font-size:4rem;margin-bottom:20px">🛒</div>
        <h2 style="margin-bottom:12px">Your cart is empty</h2>
        <p style="margin-bottom:32px">Looks like you haven't added anything yet.</p>
        <a href="/collections/all" class="btn btn-primary btn-lg">Continue Shopping</a>
      </div>
    {% else %}
      <div class="cart-grid">
        <div>
          {% for item in cart.items %}
            <div class="cart-item">
              <div class="cart-item-img">
                {% if item.image %}
                  <img src="{{ item.image | img_url: '200x' }}" alt="{{ item.title | escape }}" loading="lazy">
                {% endif %}
              </div>
              <div class="cart-item-info">
                <div class="cart-item-name">{{ item.product.title }}</div>
                <div class="cart-item-variant">{{ item.variant.title }}</div>
                <div class="cart-item-price">{{ item.final_price | money }}</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <div class="product-qty" style="margin:0">
                  <button class="qty-btn" data-action="dec">−</button>
                  <input class="qty-input" type="number" value="{{ item.quantity }}" min="1">
                  <button class="qty-btn" data-action="inc">+</button>
                </div>
                <a href="/cart/change?line={{ forloop.index }}&quantity=0" style="color:var(--text-muted);font-size:1.2rem">✕</a>
              </div>
            </div>
          {% endfor %}
        </div>
        <div class="cart-summary">
          <h3>Order Summary</h3>
          <div class="cart-summary-row"><span>Subtotal</span><span>{{ cart.total_price | money }}</span></div>
          <div class="cart-summary-row"><span>Shipping</span><span>Calculated at checkout</span></div>
          <div class="cart-summary-row total"><span>Total</span><span>{{ cart.total_price | money }}</span></div>
          <a href="/checkout" class="btn btn-primary btn-full btn-lg">Proceed to Checkout</a>
          <a href="/collections/all" class="btn btn-outline btn-full" style="margin-top:10px">Continue Shopping</a>
        </div>
      </div>
    {% endif %}
  </div>
</div>
""")

# ─────────────────────────────────────────────────────────────────
# TEMPLATES / 404.LIQUID
# ─────────────────────────────────────────────────────────────────
w("templates/404.liquid", """<div class="not-found section">
  <div class="container">
    <div class="not-found-number">404</div>
    <h2>Page Not Found</h2>
    <p>The page you're looking for doesn't exist or has been moved.</p>
    <a href="/" class="btn btn-primary btn-lg">Back to Home</a>
  </div>
</div>
""")

# ─────────────────────────────────────────────────────────────────
# CONFIG / SETTINGS_SCHEMA.JSON
# ─────────────────────────────────────────────────────────────────
w("config/settings_schema.json", json.dumps([
  {
    "name": "theme_info",
    "theme_name": "Pawsy Palais",
    "theme_version": "1.0.0",
    "theme_author": "Pawsy Market",
    "theme_documentation_url": "https://pawsymarket-store.myshopify.com",
    "theme_support_url": "https://pawsymarket-store.myshopify.com"
  },
  {
    "name": "Colors",
    "settings": [
      { "type": "color", "id": "color_primary", "label": "Primary color", "default": "#1C2B1C" },
      { "type": "color", "id": "color_accent",  "label": "Accent color",  "default": "#C4A96B" },
      { "type": "color", "id": "color_bg",       "label": "Background",    "default": "#FAFAF5" }
    ]
  },
  {
    "name": "Typography",
    "settings": [
      { "type": "font_picker", "id": "heading_font", "label": "Heading font", "default": "playfair_display_n4" },
      { "type": "font_picker", "id": "body_font",    "label": "Body font",    "default": "dm_sans_n4" }
    ]
  }
], indent=2))

# ─────────────────────────────────────────────────────────────────
# CONFIG / SETTINGS_DATA.JSON
# ─────────────────────────────────────────────────────────────────
w("config/settings_data.json", json.dumps({
  "current": {
    "color_primary": "#1C2B1C",
    "color_accent":  "#C4A96B",
    "color_bg":      "#FAFAF5"
  }
}, indent=2))

# ─────────────────────────────────────────────────────────────────
# LOCALES / EN.DEFAULT.JSON
# ─────────────────────────────────────────────────────────────────
w("locales/en.default.json", json.dumps({
  "general": {
    "newsletter_label": "Email address",
    "password_page": { "login_form_heading": "Enter store using password", "login_form_password_label": "Password", "login_form_submit": "Enter" }
  },
  "products": {
    "product": { "add_to_cart": "Add to Cart", "sold_out": "Sold Out", "unavailable": "Unavailable" }
  },
  "cart": {
    "general": { "title": "Your Cart", "empty": "Your cart is empty", "checkout": "Checkout" }
  }
}, indent=2))

# ─────────────────────────────────────────────────────────────────
# ZIP THE THEME
# ─────────────────────────────────────────────────────────────────
print("\\nZipping theme...")
with zipfile.ZipFile(ZIP_PATH, 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, dirs, files in os.walk(THEME_DIR):
        for file in files:
            filepath = os.path.join(root, file)
            arcname  = os.path.relpath(filepath, THEME_DIR)
            zf.write(filepath, arcname)

size_kb = os.path.getsize(ZIP_PATH) / 1024
print(f"\\nDone! ZIP: {ZIP_PATH} ({size_kb:.1f} KB)")
print(f"Files in theme: {sum(len(f) for _, _, f in os.walk(THEME_DIR))}")
