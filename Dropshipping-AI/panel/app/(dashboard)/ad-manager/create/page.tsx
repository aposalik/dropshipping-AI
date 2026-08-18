'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';

// ---------- TYPES ----------
interface MyProduct {
  shopifyId: number;
  title: string;
  image: string | null;
  storeName: string;
  storeDomain: string;
  price: string;
  status: string;
}

type Step = 'campaign' | 'audience' | 'creative' | 'review';

const CTA_OPTIONS = [
  { value: 'SHOP_NOW',    label: 'Shop Now' },
  { value: 'LEARN_MORE',  label: 'Learn More' },
  { value: 'GET_OFFER',   label: 'Get Offer' },
  { value: 'BUY_NOW',     label: 'Buy Now' },
  { value: 'SIGN_UP',     label: 'Sign Up' },
  { value: 'SUBSCRIBE',   label: 'Subscribe' },
  { value: 'DOWNLOAD',    label: 'Download' },
  { value: 'GET_QUOTE',   label: 'Get Quote' },
  { value: 'BOOK_NOW',    label: 'Book Now' },
  { value: 'CONTACT_US',  label: 'Contact Us' },
];

const PLACEMENTS = [
  { id: 'feed',    label: 'Feed', sub: 'Facebook & Instagram main feed' },
  { id: 'reels',   label: 'Reels', sub: 'Short-form video placement' },
  { id: 'stories', label: 'Stories', sub: 'Full-screen stories format' },
];

const STEPS: { key: Step; label: string }[] = [
  { key: 'campaign',  label: '1. Campaign' },
  { key: 'audience',  label: '2. Audience' },
  { key: 'creative',  label: '3. Creative' },
  { key: 'review',    label: '4. Review' },
];

const STEP_ORDER: Step[] = ['campaign', 'audience', 'creative', 'review'];

// ---------- PAGE ----------
export default function CreateCampaignPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('campaign');
  const currentIdx = STEP_ORDER.indexOf(step);

  // Step 1 — Campaign
  const [campaignName, setCampaignName] = useState('');
  const [dailyBudget, setDailyBudget]   = useState('');

  // Step 2 — Audience
  const [countriesInput, setCountriesInput] = useState('US');
  const [ageMin, setAgeMin]               = useState('18');
  const [ageMax, setAgeMax]               = useState('65');
  const [placements, setPlacements]       = useState<string[]>(['feed', 'reels', 'stories']);

  // Step 3 — Creative
  const [imageMode, setImageMode]         = useState<'url' | 'products'>('url');
  const [imageUrl, setImageUrl]           = useState('');
  const [destinationUrl, setDestinationUrl] = useState('');
  const [adCopy, setAdCopy]               = useState('');
  const [ctaButton, setCtaButton]         = useState('SHOP_NOW');
  const [pageId, setPageId]               = useState('');
  const [myProducts, setMyProducts]       = useState<MyProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<MyProduct | null>(null);

  // Launch
  const [launching, setLaunching]         = useState(false);
  const [launchError, setLaunchError]     = useState('');
  const [launchResult, setLaunchResult]   = useState<{ campaign_id: string; adset_id: string; ad_id: string } | null>(null);

  useEffect(() => {
    if (imageMode === 'products' && myProducts.length === 0) {
      setProductsLoading(true);
      fetch('/api/shopify/products')
        .then(r => r.json())
        .then(d => setMyProducts(d.products || []))
        .catch(() => {})
        .finally(() => setProductsLoading(false));
    }
  }, [imageMode]);

  function togglePlacement(id: string) {
    setPlacements(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id],
    );
  }

  function selectProduct(p: MyProduct) {
    setSelectedProduct(p);
    if (p.image) setImageUrl(p.image);
  }

  function canAdvance(): boolean {
    if (step === 'campaign') return campaignName.trim().length > 0 && parseFloat(dailyBudget) >= 1;
    if (step === 'audience') return placements.length > 0;
    if (step === 'creative') return imageUrl.trim().length > 0 && destinationUrl.trim().length > 0 && pageId.trim().length > 0;
    return true;
  }

  function next() {
    if (!canAdvance()) return;
    const nextIdx = currentIdx + 1;
    if (nextIdx < STEP_ORDER.length) setStep(STEP_ORDER[nextIdx]);
  }

  function back() {
    const prevIdx = currentIdx - 1;
    if (prevIdx >= 0) setStep(STEP_ORDER[prevIdx]);
  }

  async function launch() {
    setLaunching(true);
    setLaunchError('');
    try {
      const res = await fetch('/api/meta/campaigns/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignName: campaignName.trim(),
          dailyBudget: parseFloat(dailyBudget),
          countries: countriesInput.split(',').map(c => c.trim().toUpperCase()).filter(Boolean),
          ageMin: parseInt(ageMin, 10),
          ageMax: parseInt(ageMax, 10),
          placements,
          pageId: pageId.trim(),
          imageUrl: imageUrl.trim(),
          adCopy: adCopy.trim(),
          ctaButton,
          destinationUrl: destinationUrl.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Launch failed');
      setLaunchResult(data);
    } catch (e: unknown) {
      setLaunchError(e instanceof Error ? e.message : 'Launch failed');
    } finally {
      setLaunching(false);
    }
  }

  const filteredProducts = myProducts.filter(p =>
    p.title.toLowerCase().includes(productSearch.toLowerCase()),
  );

  const countries = countriesInput.split(',').map(c => c.trim().toUpperCase()).filter(Boolean);

  // If launch succeeded, show success screen
  if (launchResult) {
    return (
      <div style={{ maxWidth: 600, margin: '80px auto', textAlign: 'center' }}>
        <div style={{ fontSize: 48, marginBottom: 16 }}>✓</div>
        <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 8 }}>Campaign Created</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 28 }}>
          Everything is set to <strong>PAUSED</strong>. Review your campaign in Ads Manager, then activate when you're ready.
        </p>
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 24px', marginBottom: 24, textAlign: 'left' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            {[
              { label: 'Campaign ID', value: launchResult.campaign_id },
              { label: 'Ad Set ID', value: launchResult.adset_id },
              { label: 'Ad ID', value: launchResult.ad_id },
            ].map(row => (
              <div key={row.label}>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, marginBottom: 3 }}>{row.label}</div>
                <div style={{ fontSize: 12, fontFamily: 'monospace', color: 'var(--accent)' }}>{row.value}</div>
              </div>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button onClick={() => router.push('/ad-manager')}
            style={{ padding: '12px 28px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>
            Back to Ad Manager
          </button>
          <button onClick={() => { setLaunchResult(null); setCampaignName(''); setDailyBudget(''); setImageUrl(''); setAdCopy(''); setPageId(''); setDestinationUrl(''); setStep('campaign'); }}
            style={{ padding: '12px 28px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>
            Create Another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 800, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <button onClick={() => router.push('/ad-manager')}
          style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', padding: '0 0 12px', display: 'flex', alignItems: 'center', gap: 6 }}>
          ← Back to Ad Manager
        </button>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>New Campaign</h1>
        <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>
          Create a Facebook & Instagram campaign in 4 steps. Everything starts as <strong>PAUSED</strong> — you activate manually after review.
        </p>
      </div>

      {/* Progress bar */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 36, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
        {STEPS.map((s, i) => {
          const done   = i < currentIdx;
          const active = i === currentIdx;
          return (
            <div key={s.key} style={{
              flex: 1, padding: '12px 16px',
              background: done ? 'rgba(124,106,247,0.08)' : active ? 'rgba(124,106,247,0.18)' : 'transparent',
              borderRight: i < STEPS.length - 1 ? '1px solid var(--border)' : 'none',
              textAlign: 'center',
              cursor: done ? 'pointer' : 'default',
            }}
            onClick={() => { if (done) setStep(STEP_ORDER[i]); }}>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 500, color: active ? 'var(--accent)' : done ? 'var(--accent)' : 'var(--text-muted)' }}>
                {done ? '✓ ' : ''}{s.label}
              </div>
            </div>
          );
        })}
      </div>

      {launchError && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: '12px 16px', marginBottom: 24, color: '#ef4444', fontSize: 14 }}>
          {launchError}
          <button onClick={() => setLaunchError('')} style={{ marginLeft: 12, background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 16 }}>×</button>
        </div>
      )}

      {/* STEP 1 — Campaign */}
      {step === 'campaign' && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Campaign Settings</h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 24, marginTop: 0 }}>
            Objective is always <strong>Outcome Sales</strong> — the right choice for dropshipping conversion campaigns.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Campaign Name</label>
              <input
                value={campaignName}
                onChange={e => setCampaignName(e.target.value)}
                placeholder="e.g. Summer Sale — Yoga Mat — US"
                style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                Be descriptive — include product, audience, or promotion so you can identify it later.
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Daily Budget (USD)</label>
              <div style={{ position: 'relative', display: 'inline-block', width: '100%' }}>
                <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)', fontWeight: 600, fontSize: 15 }}>$</span>
                <input
                  type="number"
                  value={dailyBudget}
                  onChange={e => setDailyBudget(e.target.value)}
                  placeholder="50"
                  min={1}
                  step={1}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px 11px 30px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                Minimum $1/day. Meta recommends starting with $20-50/day for new campaigns.
              </div>
            </div>

            <div style={{ padding: '14px 18px', borderRadius: 10, background: 'rgba(124,106,247,0.06)', border: '1px solid rgba(124,106,247,0.2)' }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Objective: Outcome Sales</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
                Meta will optimize delivery for purchase conversions. Requires the Meta Pixel to be installed on your store.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2 — Audience */}
      {step === 'audience' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Target Audience</h2>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 24, marginTop: 0 }}>
              Keep it broad for new campaigns — Meta's algorithm finds buyers on its own when given room.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Countries</label>
                <input
                  value={countriesInput}
                  onChange={e => setCountriesInput(e.target.value)}
                  placeholder="US, CA, GB"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                  Comma-separated 2-letter country codes. For US-only: US
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Age Min</label>
                <input
                  type="number"
                  value={ageMin}
                  onChange={e => setAgeMin(e.target.value)}
                  min={18} max={65}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Age Max</label>
                <input
                  type="number"
                  value={ageMax}
                  onChange={e => setAgeMax(e.target.value)}
                  min={18} max={65}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
              </div>
            </div>
          </div>

          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Placements</h2>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20, marginTop: 0 }}>
              Select where your ads will appear. All placements = more reach + lower CPM.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {PLACEMENTS.map(pl => {
                const selected = placements.includes(pl.id);
                return (
                  <div
                    key={pl.id}
                    onClick={() => togglePlacement(pl.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px',
                      borderRadius: 10, cursor: 'pointer',
                      border: selected ? '2px solid var(--accent)' : '1px solid var(--border)',
                      background: selected ? 'rgba(124,106,247,0.08)' : 'transparent',
                    }}>
                    <div style={{
                      width: 20, height: 20, borderRadius: 5,
                      border: selected ? '2px solid var(--accent)' : '2px solid var(--border)',
                      background: selected ? 'var(--accent)' : 'transparent',
                      flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      {selected && <span style={{ color: '#fff', fontSize: 13, fontWeight: 700, lineHeight: 1 }}>✓</span>}
                    </div>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{pl.label}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{pl.sub}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            {placements.length === 0 && (
              <div style={{ marginTop: 10, fontSize: 12, color: '#ef4444' }}>Select at least one placement.</div>
            )}
          </div>
        </div>
      )}

      {/* STEP 3 — Creative */}
      {step === 'creative' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Page ID */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Facebook Page</h2>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16, marginTop: 0 }}>
              Your ad will appear as posted from this page. Find your Page ID at facebook.com/settings → About.
            </p>
            <input
              value={pageId}
              onChange={e => setPageId(e.target.value)}
              placeholder="e.g. 123456789012345"
              style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
            />
          </div>

          {/* Ad Image */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 16 }}>Ad Image</h2>

            <div style={{ display: 'flex', marginBottom: 20, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', width: 'fit-content' }}>
              {(['url', 'products'] as const).map((mode, i) => (
                <button key={mode} onClick={() => { setImageMode(mode); setSelectedProduct(null); }}
                  style={{
                    padding: '9px 20px', border: 'none',
                    borderRight: i === 0 ? '1px solid var(--border)' : 'none',
                    background: imageMode === mode ? 'var(--accent)' : 'transparent',
                    color: imageMode === mode ? '#fff' : 'var(--text-muted)',
                    fontWeight: imageMode === mode ? 600 : 400,
                    fontSize: 13, cursor: 'pointer',
                  }}>
                  {mode === 'url' ? 'Paste URL' : 'My Products'}
                </button>
              ))}
            </div>

            {imageMode === 'url' && (
              <div>
                <input
                  value={imageUrl}
                  onChange={e => setImageUrl(e.target.value)}
                  placeholder="https://cdn.shopify.com/..."
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                  Use a 1:1 or 4:5 image for best results. JPEG or PNG, min 1080px wide.
                </div>
                {imageUrl && (
                  <div style={{ marginTop: 14, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <div style={{ width: 100, height: 100, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', flexShrink: 0 }}>
                      <img src={imageUrl} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingTop: 4 }}>Image preview</div>
                  </div>
                )}
              </div>
            )}

            {imageMode === 'products' && (
              <div>
                <input
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  placeholder="Search products..."
                  style={{ width: '100%', boxSizing: 'border-box', padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, outline: 'none', marginBottom: 12 }}
                />
                {productsLoading ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 13 }}>Loading products...</div>
                ) : filteredProducts.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                    {myProducts.length === 0 ? 'No Shopify stores connected. Go to Settings.' : 'No products match.'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto', paddingRight: 4 }}>
                    {filteredProducts.map(p => {
                      const sel = selectedProduct?.shopifyId === p.shopifyId;
                      return (
                        <div key={p.shopifyId} onClick={() => selectProduct(p)}
                          style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 12px', borderRadius: 10, cursor: 'pointer', border: sel ? '2px solid var(--accent)' : '1px solid var(--border)', background: sel ? 'rgba(124,106,247,0.08)' : 'transparent' }}>
                          <div style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', flexShrink: 0, background: 'var(--bg)', border: '1px solid var(--border)' }}>
                            {p.image ? <img src={p.image} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%', color: 'var(--text-muted)', fontSize: 18 }}>◈</span>}
                          </div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.title}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{p.storeName} · ${p.price}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {selectedProduct && (
                  <div style={{ marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
                    Image set to: <strong style={{ color: 'var(--text)' }}>{selectedProduct.title}</strong>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Copy & CTA */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
            <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 20 }}>Ad Copy & CTA</h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Ad Copy</label>
                <textarea
                  value={adCopy}
                  onChange={e => setAdCopy(e.target.value)}
                  placeholder="Write your ad caption here. Keep it short, benefit-focused, and end with a call to action."
                  rows={4}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', resize: 'vertical', lineHeight: 1.6 }}
                />
                <div style={{ fontSize: 11, color: adCopy.length > 500 ? '#f59e0b' : 'var(--text-muted)', marginTop: 4 }}>
                  {adCopy.length} chars — under 150 performs best
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Destination URL</label>
                <input
                  value={destinationUrl}
                  onChange={e => setDestinationUrl(e.target.value)}
                  placeholder="https://yourstore.com/products/yoga-mat"
                  style={{ width: '100%', boxSizing: 'border-box', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>CTA Button</label>
                <select
                  value={ctaButton}
                  onChange={e => setCtaButton(e.target.value)}
                  style={{ width: '100%', padding: '11px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', cursor: 'pointer' }}>
                  {CTA_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4 — Review */}
      {step === 'review' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Summary header */}
          <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 12, padding: '16px 22px' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#10b981', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Ready to Launch</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Everything will be created as <strong>PAUSED</strong>. Activate in Meta Ads Manager after you've reviewed it there.
            </div>
          </div>

          {/* Campaign details */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 14 }}>Campaign</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 32px' }}>
              <ReviewRow label="Name"      value={campaignName} />
              <ReviewRow label="Daily Budget" value={`$${parseFloat(dailyBudget || '0').toFixed(2)}/day`} />
              <ReviewRow label="Objective" value="Outcome Sales" />
              <ReviewRow label="Status"    value="PAUSED" />
            </div>
          </div>

          {/* Audience details */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 14 }}>Audience</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 32px' }}>
              <ReviewRow label="Countries" value={countries.join(', ') || 'US'} />
              <ReviewRow label="Age Range" value={`${ageMin}–${ageMax}`} />
              <ReviewRow label="Placements" value={placements.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(', ')} />
            </div>
          </div>

          {/* Creative details */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 14 }}>Creative</div>
            <div style={{ display: 'grid', gridTemplateColumns: imageUrl ? '1fr 100px' : '1fr', gap: 16, alignItems: 'start' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 32px' }}>
                <ReviewRow label="Page ID"       value={pageId} />
                <ReviewRow label="CTA Button"    value={CTA_OPTIONS.find(o => o.value === ctaButton)?.label ?? ctaButton} />
                <ReviewRow label="Destination"   value={destinationUrl} truncate />
                <ReviewRow label="Image URL"     value={imageUrl} truncate />
                {adCopy && <div style={{ gridColumn: '1 / -1' }}><ReviewRow label="Ad Copy" value={adCopy} /></div>}
              </div>
              {imageUrl && (
                <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', aspectRatio: '1', width: 100 }}>
                  <img src={imageUrl} alt="Ad preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { (e.target as HTMLImageElement).style.opacity = '0.3'; }} />
                </div>
              )}
            </div>
          </div>

          <button
            onClick={launch}
            disabled={launching}
            style={{ padding: '14px 32px', borderRadius: 10, border: 'none', background: launching ? 'rgba(16,185,129,0.4)' : '#10b981', color: '#fff', fontWeight: 700, fontSize: 15, cursor: launching ? 'wait' : 'pointer', alignSelf: 'flex-start' }}>
            {launching ? 'Creating campaign...' : 'Launch Campaign (starts PAUSED)'}
          </button>
        </div>
      )}

      {/* Navigation */}
      {!launchResult && (
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28 }}>
          <button
            onClick={back}
            disabled={currentIdx === 0}
            style={{ padding: '11px 24px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontWeight: 600, fontSize: 14, cursor: currentIdx === 0 ? 'not-allowed' : 'pointer', opacity: currentIdx === 0 ? 0.4 : 1 }}>
            Back
          </button>
          {step !== 'review' && (
            <button
              onClick={next}
              disabled={!canAdvance()}
              style={{ padding: '11px 28px', borderRadius: 8, border: 'none', background: canAdvance() ? 'var(--accent)' : 'rgba(124,106,247,0.3)', color: '#fff', fontWeight: 600, fontSize: 14, cursor: canAdvance() ? 'pointer' : 'not-allowed' }}>
              Continue
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- HELPERS ----------
function ReviewRow({ label, value, truncate }: { label: string; value: string; truncate?: boolean }) {
  return (
    <div>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 3 }}>{label}</div>
      <div style={{ fontSize: 13, fontWeight: 500, ...(truncate ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } : { lineHeight: 1.5 }) }}>{value || '—'}</div>
    </div>
  );
}
