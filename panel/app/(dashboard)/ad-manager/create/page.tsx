'use client';
import { StaticText, useTranslation } from '@/lib/i18n';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

// ---------- TYPES ----------
interface MyProduct {
  shopifyId: number;
  storeId: number;
  title: string;
  handle: string;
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
  const { tx } = useTranslation();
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

  function selectImageMode(mode: 'url' | 'products') {
    setImageMode(mode);
    setSelectedProduct(null);
    if (mode !== 'products' || myProducts.length > 0 || productsLoading) return;

    setProductsLoading(true);
    fetch('/api/shopify/products')
      .then(r => r.json())
      .then(d => setMyProducts(d.products || []))
      .catch(() => {})
      .finally(() => setProductsLoading(false));
  }

  function togglePlacement(id: string) {
    setPlacements(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id],
    );
  }

  function selectProduct(p: MyProduct) {
    setSelectedProduct(p);
    if (p.image) setImageUrl(p.image);
    if (p.handle && p.storeDomain) setDestinationUrl(`https://${p.storeDomain}/products/${p.handle}`);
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
          shopifyStoreId: selectedProduct?.storeId,
          shopifyProductId: selectedProduct?.shopifyId,
          shopifyProductTitle: selectedProduct?.title,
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
      <div className="max-w-[600px] mx-auto mt-20 text-center">
        <div className="s-empty-icon">✓</div>
        <h1 className="text-2xl font-bold mb-2"><StaticText text={"Campaign Created"} /></h1>
        <p className="text-sm mb-7" style={{ color: 'var(--text-muted)' }}>
          <StaticText text={"Everything is set to"} />{' '}<strong>PAUSED</strong><StaticText text={". Review your campaign in Ads Manager, then activate when you're ready."} /></p>
        <div className="s-card text-left mb-6" style={{ padding: '18px 24px' }}>
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Campaign ID', value: launchResult.campaign_id },
              { label: 'Ad Set ID', value: launchResult.adset_id },
              { label: 'Ad ID', value: launchResult.ad_id },
            ].map(row => (
              <div key={row.label}>
                <div className="s-label mb-1">{tx(row.label)}</div>
                <div className="text-xs font-mono" style={{ color: 'var(--accent)' }}>{row.value}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="flex gap-2.5 justify-center">
          <button onClick={() => router.push('/ad-manager')} className="s-btn s-btn-primary">
            <StaticText text={"Back to Ad Manager"} /></button>
          <button onClick={() => { setLaunchResult(null); setCampaignName(''); setDailyBudget(''); setImageUrl(''); setAdCopy(''); setPageId(''); setDestinationUrl(''); setStep('campaign'); }}
            className="s-btn s-btn-secondary">
            <StaticText text={"Create Another"} /></button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 800, margin: '0 auto' }}>
      {/* Header */}
      <div className="mb-8">
        <button onClick={() => router.push('/ad-manager')}
          className="s-btn s-btn-ghost s-btn-sm mb-3 px-0">
          <StaticText text={"← Back to Ad Manager"} /></button>
        <h1 className="text-2xl font-bold m-0"><StaticText text={"New Campaign"} /></h1>
        <p className="text-sm mt-1.5" style={{ color: 'var(--text-muted)' }}>
          <StaticText text={"Create a Facebook & Instagram campaign in 4 steps. Everything starts as"} />{' '}<strong>PAUSED</strong> {' '}<StaticText text={"— you activate manually after review."} /></p>
      </div>

      {/* Progress bar */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 36, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
        {STEPS.map((s, i) => {
          const done   = i < currentIdx;
          const active = i === currentIdx;
          return (
            <div key={s.key} style={{
              flex: 1, padding: '12px 16px',
              background: done ? 'rgba(140,180,61,0.08)' : active ? 'rgba(140,180,61,0.18)' : 'transparent',
              borderRight: i < STEPS.length - 1 ? '1px solid var(--border)' : 'none',
              textAlign: 'center',
              cursor: done ? 'pointer' : 'default',
            }}
            onClick={() => { if (done) setStep(STEP_ORDER[i]); }}>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 500, color: active ? 'var(--accent)' : done ? 'var(--accent)' : 'var(--text-muted)' }}>
                {done ? '✓ ' : ''}{tx(s.label)}
              </div>
            </div>
          );
        })}
      </div>

      {launchError && (
        <div className="rounded-xl p-4 mb-6 text-sm flex items-center justify-between" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
          {launchError}
          <button onClick={() => setLaunchError('')} className="s-btn s-btn-ghost s-btn-xs" style={{ color: 'var(--danger)' }}>×</button>
        </div>
      )}

      {/* STEP 1 — Campaign */}
      {step === 'campaign' && (
        <div className="s-card" style={{ padding: 28 }}>
          <h2 className="text-[17px] font-semibold mb-1.5"><StaticText text={"Campaign Settings"} /></h2>
          <p className="text-[13px] mb-6 mt-0" style={{ color: 'var(--text-muted)' }}>
            <StaticText text={"Objective is always"} />{' '}<strong>Outcome Sales</strong> {' '}<StaticText text={"— the right choice for dropshipping conversion campaigns."} /></p>

          <div className="flex flex-col gap-5">
            <div>
              <label className="s-label"><StaticText text={"Campaign Name"} /></label>
              <input
                value={campaignName}
                onChange={e => setCampaignName(e.target.value)}
                placeholder={tx("e.g. Summer Sale — Yoga Mat — US")}
                className="s-input w-full"
              />
              <div className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"Be descriptive — include product, audience, or promotion so you can identify it later."} /></div>
            </div>

            <div>
              <label className="s-label"><StaticText text={"Daily Budget (USD)"} /></label>
              <div className="relative w-full">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-[15px]" style={{ color: 'var(--text-muted)' }}>$</span>
                <input
                  type="number"
                  value={dailyBudget}
                  onChange={e => setDailyBudget(e.target.value)}
                  placeholder="50"
                  min={1}
                  step={1}
                  className="s-input w-full pl-[30px]"
                />
              </div>
              <div className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"Minimum $1/day. Meta recommends starting with $20-50/day for new campaigns."} /></div>
            </div>

            <div className="s-info">
              <div className="text-[13px] font-semibold mb-1.5"><StaticText text={"Objective: Outcome Sales"} /></div>
              <div className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"Meta will optimize delivery for purchase conversions. Requires the Meta Pixel to be installed on your store."} /></div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 2 — Audience */}
      {step === 'audience' && (
        <div className="flex flex-col gap-5">
          <div className="s-card" style={{ padding: 28 }}>
            <h2 className="text-[17px] font-semibold mb-1.5"><StaticText text={"Target Audience"} /></h2>
            <p className="text-[13px] mb-6 mt-0" style={{ color: 'var(--text-muted)' }}>
              <StaticText text={"Keep it broad for new campaigns — Meta's algorithm finds buyers on its own when given room."} /></p>

            <div className="grid grid-cols-2 gap-5">
              <div className="col-span-2">
                <label className="s-label"><StaticText text={"Countries"} /></label>
                <input
                  value={countriesInput}
                  onChange={e => setCountriesInput(e.target.value)}
                  placeholder="US, CA, GB"
                  className="s-input w-full"
                />
                <div className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                  <StaticText text={"Comma-separated 2-letter country codes. For US-only: US"} /></div>
              </div>

              <div>
                <label className="s-label"><StaticText text={"Age Min"} /></label>
                <input
                  type="number"
                  value={ageMin}
                  onChange={e => setAgeMin(e.target.value)}
                  min={18} max={65}
                  className="s-input w-full"
                />
              </div>

              <div>
                <label className="s-label"><StaticText text={"Age Max"} /></label>
                <input
                  type="number"
                  value={ageMax}
                  onChange={e => setAgeMax(e.target.value)}
                  min={18} max={65}
                  className="s-input w-full"
                />
              </div>
            </div>
          </div>

          <div className="s-card" style={{ padding: 28 }}>
            <h2 className="text-[17px] font-semibold mb-1.5"><StaticText text={"Placements"} /></h2>
            <p className="text-[13px] mb-5 mt-0" style={{ color: 'var(--text-muted)' }}>
              <StaticText text={"Select where your ads will appear. All placements = more reach + lower CPM."} /></p>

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
                      background: selected ? 'rgba(140,180,61,0.08)' : 'transparent',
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
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{tx(pl.label)}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{pl.sub}</div>
                    </div>
                  </div>
                );
              })}
            </div>
            {placements.length === 0 && (
              <div style={{ marginTop: 10, fontSize: 12, color: '#ef4444' }}><StaticText text={"Select at least one placement."} /></div>
            )}
          </div>
        </div>
      )}

      {/* STEP 3 — Creative */}
      {step === 'creative' && (
        <div className="flex flex-col gap-5">
          {/* Page ID */}
          <div className="s-card" style={{ padding: 28 }}>
            <h2 className="text-[17px] font-semibold mb-1.5"><StaticText text={"Facebook Page"} /></h2>
            <p className="text-[13px] mb-4 mt-0" style={{ color: 'var(--text-muted)' }}>
              <StaticText text={"Your ad will appear as posted from this page. Find your Page ID at facebook.com/settings → About."} /></p>
            <input
              value={pageId}
              onChange={e => setPageId(e.target.value)}
              placeholder={tx("e.g. 123456789012345")}
              className="s-input w-full"
            />
          </div>

          {/* Ad Image */}
          <div className="s-card" style={{ padding: 28 }}>
            <h2 className="text-[17px] font-semibold mb-4"><StaticText text={"Ad Image"} /></h2>

            <div className="flex mb-5 w-fit">
              {(['url', 'products'] as const).map(mode => (
                <button key={mode} onClick={() => selectImageMode(mode)}
                  className="s-pill"
                  data-active={imageMode === mode}
                  style={imageMode === mode ? { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' } : {}}>
                  {mode === 'url' ? tx("Paste URL") : tx("My Products")}
                </button>
              ))}
            </div>

            {imageMode === 'url' && (
              <div>
                <input
                  value={imageUrl}
                  onChange={e => setImageUrl(e.target.value)}
                  placeholder="https://cdn.shopify.com/..."
                  className="s-input w-full"
                />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 5 }}>
                  <StaticText text={"Use a 1:1 or 4:5 image for best results. JPEG or PNG, min 1080px wide."} /></div>
                {imageUrl && (
                  <div style={{ marginTop: 14, display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                    <div style={{ width: 100, height: 100, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', flexShrink: 0 }}>
                      <img src={imageUrl} alt={tx("Preview")} style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', paddingTop: 4 }}><StaticText text={"Image preview"} /></div>
                  </div>
                )}
              </div>
            )}

            {imageMode === 'products' && (
              <div>
                <input
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  placeholder={tx("Search products...")}
                  className="s-input w-full mb-3"
                />
                {productsLoading ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"Loading products..."} /></div>
                ) : filteredProducts.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                    {myProducts.length === 0 ? tx("No Shopify stores connected. Go to Settings.") : tx("No products match.")}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto', paddingRight: 4 }}>
                    {filteredProducts.map(p => {
                      const sel = selectedProduct?.shopifyId === p.shopifyId;
                      return (
                        <div key={p.shopifyId} onClick={() => selectProduct(p)}
                          style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 12px', borderRadius: 10, cursor: 'pointer', border: sel ? '2px solid var(--accent)' : '1px solid var(--border)', background: sel ? 'rgba(140,180,61,0.08)' : 'transparent' }}>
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
                    <StaticText text={"Image set to:"} />{' '}<strong style={{ color: 'var(--text)' }}>{selectedProduct.title}</strong>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Copy & CTA */}
          <div className="s-card" style={{ padding: 28 }}>
            <h2 className="text-[17px] font-semibold mb-5"><StaticText text={"Ad Copy & CTA"} /></h2>

            <div className="flex flex-col gap-4.5">
              <div>
                <label className="s-label"><StaticText text={"Ad Copy"} /></label>
                <textarea
                  value={adCopy}
                  onChange={e => setAdCopy(e.target.value)}
                  placeholder={tx("Write your ad caption here. Keep it short, benefit-focused, and end with a call to action.")}
                  rows={4}
                  className="s-input w-full resize-y leading-relaxed"
                />
                <div className="text-[11px] mt-1" style={{ color: adCopy.length > 500 ? '#f59e0b' : 'var(--text-muted)' }}>
                  {adCopy.length} {' '}<StaticText text={"chars — under 150 performs best"} /></div>
              </div>

              <div>
                <label className="s-label"><StaticText text={"Destination URL"} /></label>
                <input
                  value={destinationUrl}
                  onChange={e => setDestinationUrl(e.target.value)}
                  placeholder="https://yourstore.com/products/yoga-mat"
                  className="s-input w-full"
                />
              </div>

              <div>
                <label className="s-label"><StaticText text={"CTA Button"} /></label>
                <select
                  value={ctaButton}
                  onChange={e => setCtaButton(e.target.value)}
                  className="s-input w-full cursor-pointer">
                  {CTA_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>{tx(opt.label)}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4 — Review */}
      {step === 'review' && (
        <div className="flex flex-col gap-4">
          {/* Summary header */}
          <div className="s-info" style={{ background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.2)' }}>
            <div className="text-[13px] font-bold mb-1 uppercase tracking-wide" style={{ color: '#10b981' }}><StaticText text={"Ready to Launch"} /></div>
            <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              <StaticText text="Everything will be created as" />{' '}<strong>PAUSED</strong><StaticText text={". Activate in Meta Ads Manager after you've reviewed it there."} /></div>
          </div>

          {/* Campaign details */}
          <div className="s-card" style={{ padding: 24 }}>
            <div className="text-xs font-bold uppercase tracking-wider mb-3.5" style={{ color: 'var(--accent)' }}><StaticText text={"Campaign"} /></div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2.5">
              <ReviewRow label={tx("Name")}      value={campaignName} />
              <ReviewRow label={tx("Daily Budget")} value={`$${parseFloat(dailyBudget || '0').toFixed(2)}/day`} />
              <ReviewRow label={tx("Objective")} value="Outcome Sales" />
              <ReviewRow label={tx("Status")}    value="PAUSED" />
            </div>
          </div>

          {/* Audience details */}
          <div className="s-card" style={{ padding: 24 }}>
            <div className="text-xs font-bold uppercase tracking-wider mb-3.5" style={{ color: 'var(--accent)' }}><StaticText text={"Audience"} /></div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-2.5">
              <ReviewRow label={tx("Countries")} value={countries.join(', ') || 'US'} />
              <ReviewRow label={tx("Age Range")} value={`${ageMin}–${ageMax}`} />
              <ReviewRow label={tx("Placements")} value={placements.map(p => p.charAt(0).toUpperCase() + p.slice(1)).join(', ')} />
            </div>
          </div>

          {/* Creative details */}
          <div className="s-card" style={{ padding: 24 }}>
            <div className="text-xs font-bold uppercase tracking-wider mb-3.5" style={{ color: 'var(--accent)' }}><StaticText text={"Creative"} /></div>
            <div style={{ display: 'grid', gridTemplateColumns: imageUrl ? '1fr 100px' : '1fr', gap: 16, alignItems: 'start' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 32px' }}>
                <ReviewRow label={tx("Page ID")}       value={pageId} />
                <ReviewRow label={tx("CTA Button")}    value={tx(CTA_OPTIONS.find(o => o.value === ctaButton)?.label ?? ctaButton)} />
                <ReviewRow label={tx("Destination")}   value={destinationUrl} truncate />
                <ReviewRow label={tx("Image URL")}     value={imageUrl} truncate />
                {adCopy && <div style={{ gridColumn: '1 / -1' }}><ReviewRow label={tx("Ad Copy")} value={adCopy} /></div>}
              </div>
              {imageUrl && (
                <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', aspectRatio: '1', width: 100 }}>
                  <img src={imageUrl} alt={tx("Ad preview")} style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { (e.target as HTMLImageElement).style.opacity = '0.3'; }} />
                </div>
              )}
            </div>
          </div>

          <button
            onClick={launch}
            disabled={launching}
            className="s-btn self-start text-[15px] font-bold px-8 py-3.5"
            style={{ background: launching ? 'rgba(16,185,129,0.4)' : '#10b981', color: '#fff', cursor: launching ? 'wait' : 'pointer' }}>
            {launching ? tx("Creating campaign...") : tx("Launch Campaign (starts PAUSED)")}
          </button>
        </div>
      )}

      {/* Navigation */}
      {!launchResult && (
        <div className="flex justify-between mt-7">
          <button
            onClick={back}
            disabled={currentIdx === 0}
            className="s-btn s-btn-secondary"
            style={{ opacity: currentIdx === 0 ? 0.4 : 1, cursor: currentIdx === 0 ? 'not-allowed' : 'pointer' }}>
            <StaticText text={"Back"} /></button>
          {step !== 'review' && (
            <button
              onClick={next}
              disabled={!canAdvance()}
              className="s-btn s-btn-primary"
              style={{ opacity: canAdvance() ? 1 : 0.4, cursor: canAdvance() ? 'pointer' : 'not-allowed' }}>
              <StaticText text={"Continue"} /></button>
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
      <div className="s-label mb-0.5">{label}</div>
      <div className={`text-[13px] font-medium ${truncate ? 'truncate' : 'leading-relaxed'}`}>{value || '—'}</div>
    </div>
  );
}
