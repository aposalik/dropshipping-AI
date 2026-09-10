'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

interface ShopifyProduct { shopifyId: number; storeId: number; title: string; handle: string; image: string | null; storeName: string; storeDomain: string; price: string; }
interface PoolProduct { id: number; product_name: string; product_image: string | null; store_link: string | null; signal: string | null; score: number | null; why: string | null; ad_library_url: string | null; source_run_date: string | null; }
interface EconomicsProfile { store_id: number; product_id: string; variant_id: string; currency: string; selling_price: number | null; projected: { complete: boolean; variable_cost_before_ads: number | null; contribution_before_ads: number | null; break_even_cpa: number | null; break_even_roas: number | null; target_cpa: number | null; target_roas: number | null; missing_fields: string[] }; }
interface CloudinaryAsset { public_id: string; secure_url: string; resource_type: 'image' | 'video'; format: string; }
interface TrackingSnapshot { status: string; checkedAt: string; sourceCollectedAt: string; freshnessHours: number; reasons: string[]; }
interface DraftReadiness { status: 'READY' | 'NOT_READY'; accountId: string | null; blockers: string[]; economics: { status: string; exactShopifyEconomics: boolean; sellingPrice: number | null; variableCostBeforeAds: number | null; contributionBeforeAds: number | null; breakEvenCpa: number | null; breakEvenRoas: number | null; targetCpa: number | null; targetRoas: number | null; currency: string | null; blockers: string[] }; tracking: { status: string; healthStatus: string; checkedAt: string | null; sourceCollectedAt: string | null; freshnessHours: number | null; blockers: string[] }; }
interface SavedDraft { id: string; status: string; version: number; reviewDigest: string | null; normalized: Record<string, unknown> & { campaignName: string; countries: string[]; currency: string; dailyBudget: number; testDays: number; plannedTotalTestBudget: number; pageId: string; conversionSourceId: string; adCopy: string; cta: string; product: Record<string, unknown>; creative: Record<string, unknown>; mode: string; strategy: { audience: string; placements: string; fragmentation: string } }; readiness: DraftReadiness; meta: { campaignId: string | null; adSetId: string | null; creativeId: string | null; adId: string | null }; error: string | null; }

const CTA_OPTIONS = ['SHOP_NOW', 'LEARN_MORE', 'GET_OFFER', 'BUY_NOW', 'SIGN_UP', 'SUBSCRIBE', 'DOWNLOAD', 'GET_QUOTE', 'BOOK_NOW', 'CONTACT_US'];
const CONFIRMATION = 'CREATE_PAUSED_META_DRAFT';
const WARNING = 'PAUSED · WILL NOT SPEND UNTIL ACTIVATED IN META';

function money(value: number | null | undefined, currency = 'USD') { return value == null ? '—' : `${currency} ${value.toFixed(2)}`; }
function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div><div className="s-label mb-1">{label}</div><div className="text-sm break-words">{value || '—'}</div></div>;
}

export default function CreateCampaignPage() {
  const router = useRouter();
  const [shopify, setShopify] = useState<ShopifyProduct[]>([]);
  const [pool, setPool] = useState<PoolProduct[]>([]);
  const [profiles, setProfiles] = useState<EconomicsProfile[]>([]);
  const [tracking, setTracking] = useState<TrackingSnapshot | null>(null);
  const [assets, setAssets] = useState<CloudinaryAsset[]>([]);
  const [source, setSource] = useState<'SHOPIFY' | 'PRODUCT_POOL'>('SHOPIFY');
  const [shopifyProduct, setShopifyProduct] = useState<ShopifyProduct | null>(null);
  const [poolProduct, setPoolProduct] = useState<PoolProduct | null>(null);
  const [creativeSource, setCreativeSource] = useState<'DIRECT_URL' | 'CLOUDINARY'>('DIRECT_URL');
  const [asset, setAsset] = useState<CloudinaryAsset | null>(null);
  const [creativeUrl, setCreativeUrl] = useState('');
  const [creativeId, setCreativeId] = useState('direct-image-1');
  const [creativeName, setCreativeName] = useState('Direct image');
  const [campaignName, setCampaignName] = useState('');
  const [dailyBudget, setDailyBudget] = useState('25');
  const [testDays, setTestDays] = useState('7');
  const [currency, setCurrency] = useState('USD');
  const [countries, setCountries] = useState('US');
  const [pageId, setPageId] = useState('');
  const [conversionSourceId, setConversionSourceId] = useState('');
  const [copy, setCopy] = useState('');
  const [cta, setCta] = useState('SHOP_NOW');
  const [mode, setMode] = useState<'MODERN_BROAD' | 'ADVANCED_MANUAL'>('MODERN_BROAD');
  const [ageMin, setAgeMin] = useState('18');
  const [ageMax, setAgeMax] = useState('65');
  const [placements, setPlacements] = useState<string[]>(['feed', 'reels', 'stories']);
  const [localDraftId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<SavedDraft | null>(null);
  const [dirty, setDirty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reviewChecked, setReviewChecked] = useState(false);
  const [typedConfirmation, setTypedConfirmation] = useState('');
  const [result, setResult] = useState<SavedDraft | null>(null);

  useEffect(() => {
    void Promise.allSettled([
      fetch('/api/shopify/products').then(r => r.json()).then(data => setShopify(data.products ?? [])),
      fetch('/api/niche-scraper/pool').then(r => r.json()).then(data => setPool(data.items ?? [])),
      fetch('/api/shopify/economics/profiles').then(r => r.json()).then(data => setProfiles(data.profiles ?? [])),
      fetch('/api/meta/tracking-health?date_preset=last_7d').then(r => r.json()).then(data => setTracking(data.current ?? null)),
      fetch('/api/cloudinary/media').then(r => r.json()).then(data => setAssets((data.resources ?? []).filter((item: CloudinaryAsset) => item.resource_type === 'image'))),
    ]);
  }, []);

  const mark = () => { setDirty(true); setReviewChecked(false); setTypedConfirmation(''); };
  const selectedProduct = source === 'SHOPIFY' ? shopifyProduct : poolProduct;
  const profile = useMemo(() => source === 'SHOPIFY' && shopifyProduct
    ? profiles.find(item => item.store_id === shopifyProduct.storeId && item.product_id === String(shopifyProduct.shopifyId) && item.variant_id === '') ?? null
    : null, [profiles, shopifyProduct, source]);
  const imageUrl = creativeSource === 'CLOUDINARY' ? asset?.secure_url ?? '' : creativeUrl;
  const imageName = creativeSource === 'CLOUDINARY' ? asset?.public_id ?? '' : creativeName;
  const destination = source === 'SHOPIFY' && shopifyProduct
    ? `https://${shopifyProduct.storeDomain}/products/${shopifyProduct.handle}` : poolProduct?.store_link ?? '';
  const plannedBudget = (Number(dailyBudget) || 0) * (Number(testDays) || 0);
  const requiredInputsMissing = !selectedProduct || !imageUrl || !imageName.trim()
    || (creativeSource === 'DIRECT_URL' && !creativeId.trim()) || !destination || !campaignName.trim() || !pageId.trim() || !conversionSourceId.trim();
  const clientBlockers = [
    !selectedProduct && 'Select a product.', !imageUrl && 'Select or enter an image creative.', !imageName.trim() && 'Creative name is required.',
    creativeSource === 'DIRECT_URL' && !creativeId.trim() && 'Explicit creative ID is required.',
    !destination && 'Selected product has no destination URL.', !campaignName.trim() && 'Campaign name is required.', !pageId.trim() && 'Facebook Page ID is required.',
    !conversionSourceId.trim() && 'Pixel/Dataset ID is required for PURCHASE optimization.',
    source === 'PRODUCT_POOL' && 'Product Pool items do not have exact Shopify economics until linked.',
    source === 'SHOPIFY' && !profile && 'No exact Phase 2 economics profile exists for this Shopify product.',
    tracking?.status !== 'HEALTHY' && `Latest Phase 3 tracking evidence is ${tracking?.status ?? 'MISSING'}, not HEALTHY.`,
  ].filter(Boolean) as string[];
  const displayBlockers = dirty || !draft ? clientBlockers : draft.readiness.blockers;

  function payload() {
    if (!selectedProduct) throw new Error('Select a product');
    const product = source === 'SHOPIFY' ? {
      source, storeId: shopifyProduct!.storeId, storeName: shopifyProduct!.storeName, productId: String(shopifyProduct!.shopifyId), variantId: '',
      title: shopifyProduct!.title, imageUrl: shopifyProduct!.image, destinationUrl: destination,
    } : {
      source, poolId: poolProduct!.id, name: poolProduct!.product_name, imageUrl: poolProduct!.product_image, storeLink: destination,
      sourceEvidence: { signal: poolProduct!.signal, score: poolProduct!.score, why: poolProduct!.why, adLibraryUrl: poolProduct!.ad_library_url, sourceRunDate: poolProduct!.source_run_date },
    };
    return { campaignName, mode, countries: countries.split(',').map(value => value.trim()).filter(Boolean), currency, dailyBudget: Number(dailyBudget),
      testDays: Number(testDays), pageId, conversionSourceId, adCopy: copy, cta, product,
      creative: { source: creativeSource, id: creativeSource === 'CLOUDINARY' ? asset!.public_id : creativeId, name: imageName, url: imageUrl, mediaType: 'IMAGE' },
      advanced: mode === 'ADVANCED_MANUAL' ? { ageMin: Number(ageMin), ageMax: Number(ageMax), placements } : null };
  }

  async function saveLocal(): Promise<SavedDraft> {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/meta/campaign-drafts', { method: draft ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft ? { action: 'SAVE', id: draft.id, expectedVersion: draft.version, draft: payload() }
          : { id: localDraftId, draft: payload() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Local save failed');
      const saved = data.draft as SavedDraft;
      setDraft(saved); setCampaignName(saved.normalized.campaignName); setCountries(saved.normalized.countries.join(', '));
      setCurrency(saved.normalized.currency); setDailyBudget(String(saved.normalized.dailyBudget)); setTestDays(String(saved.normalized.testDays));
      setPageId(saved.normalized.pageId); setConversionSourceId(saved.normalized.conversionSourceId); setCopy(saved.normalized.adCopy);
      setCta(saved.normalized.cta); setMode(saved.normalized.mode as 'MODERN_BROAD' | 'ADVANCED_MANUAL');
      const savedCreative = saved.normalized.creative as { id?: string; name?: string; url?: string };
      if (creativeSource === 'DIRECT_URL') { setCreativeId(savedCreative.id ?? creativeId); setCreativeName(savedCreative.name ?? creativeName); setCreativeUrl(savedCreative.url ?? creativeUrl); }
      setDirty(false); return saved;
    } finally { setBusy(false); }
  }

  async function finalizeReview() {
    setError('');
    try {
      const saved = dirty || !draft ? await saveLocal() : draft;
      setBusy(true);
      const response = await fetch('/api/meta/campaign-drafts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REVIEW', id: saved.id, expectedVersion: saved.version }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Final review failed');
      setDraft(data.draft); setDirty(false);
    } catch (e) { setError(e instanceof Error ? e.message : 'Final review failed'); } finally { setBusy(false); }
  }

  async function createPaused() {
    if (!draft?.reviewDigest || dirty) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/meta/campaigns/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        draftId: draft.id, version: draft.version, reviewDigest: draft.reviewDigest, confirmation: typedConfirmation,
      }) });
      const data = await response.json();
      if (!response.ok && !data.draft) throw new Error(data.error ?? 'PAUSED Meta creation failed');
      if (data.draft) { setDraft(data.draft); setResult(data.draft); }
      if (!response.ok) setError(data.error ?? 'Partial failure: inspect Meta Ads Manager; Sellora will not retry automatically.');
    } catch (e) { setError(e instanceof Error ? e.message : 'PAUSED Meta creation failed'); } finally { setBusy(false); }
  }

  if (result) return <div className="max-w-2xl mx-auto mt-16 space-y-5">
    <div className="s-card p-7"><h1 className="text-2xl font-bold">{result.status === 'CREATED_PAUSED' ? 'Created PAUSED in Meta' : 'Partial failure — inspect Meta'}</h1>
      <p className="mt-2 text-sm" style={{ color: 'var(--text-muted)' }}>{result.status === 'CREATED_PAUSED' ? 'The campaign, ad set, and ad were created PAUSED. Nothing was launched or activated.' : 'Some Meta objects were created. Sellora will not retry or clean them up automatically; inspect the IDs in Meta Ads Manager.'}</p>
      <div className="mt-4 font-bold" style={{ color: 'var(--danger)' }}>{WARNING}</div>
      <div className="grid grid-cols-2 gap-4 mt-5"><Row label="Campaign ID" value={result.meta.campaignId}/><Row label="Ad Set ID" value={result.meta.adSetId}/><Row label="Creative ID" value={result.meta.creativeId}/><Row label="Ad ID" value={result.meta.adId}/></div>
      {result.error && <div className="s-info mt-5" style={{ color: 'var(--danger)' }}>{result.error}</div>}
    </div>
    <button className="s-btn s-btn-secondary" onClick={() => router.push('/ad-manager')}>Back to Ad Manager</button>
  </div>;

  return <div className="max-w-5xl mx-auto pb-20 space-y-5">
    <div><button className="s-btn s-btn-ghost s-btn-sm px-0" onClick={() => router.push('/ad-manager')}>← Back to Ad Manager</button>
      <h1 className="text-2xl font-bold mt-2">Advantage+ first campaign draft</h1><p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>Save locally as often as needed. Meta receives no write until a reviewed draft is explicitly confirmed, and every delivery object is forced PAUSED.</p></div>
    {error && <div className="s-info" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }}>{error}</div>}

    <section className="s-card p-6"><h2 className="font-semibold text-lg">1 · Product identity</h2>
      <div className="flex gap-2 my-4">{(['SHOPIFY', 'PRODUCT_POOL'] as const).map(value => <button key={value} className="s-pill" data-active={source === value} onClick={() => { setSource(value); mark(); }}>{value === 'SHOPIFY' ? 'Shopify product' : 'Product Pool evidence'}</button>)}</div>
      <select className="s-input w-full" value={source === 'SHOPIFY' ? (shopifyProduct ? `${shopifyProduct.storeId}:${shopifyProduct.shopifyId}` : '') : poolProduct?.id ?? ''} onChange={event => {
        if (source === 'SHOPIFY') { const [storeId, productId] = event.target.value.split(':').map(Number); setShopifyProduct(shopify.find(item => item.storeId === storeId && item.shopifyId === productId) ?? null); }
        else setPoolProduct(pool.find(item => item.id === Number(event.target.value)) ?? null); mark(); }}>
        <option value="">Select…</option>{source === 'SHOPIFY' ? shopify.map(item => <option key={`${item.storeId}:${item.shopifyId}`} value={`${item.storeId}:${item.shopifyId}`}>{item.title} · {item.storeName}</option>) : pool.map(item => <option key={item.id} value={item.id}>{item.product_name}</option>)}</select>
      {selectedProduct && <div className="grid grid-cols-2 gap-4 mt-4"><Row label="Exact selected identity" value={source === 'SHOPIFY' ? `${shopifyProduct!.storeName} · Shopify ${shopifyProduct!.shopifyId} · ${shopifyProduct!.title}` : `Pool ${poolProduct!.id} · ${poolProduct!.product_name}`}/><Row label="Immutable destination" value={destination}/><Row label="Source evidence" value={source === 'SHOPIFY' ? 'Shopify product selection' : `${poolProduct!.signal ?? '—'} · score ${poolProduct!.score ?? '—'} · ${poolProduct!.source_run_date ?? 'undated'}`}/><Row label="Economics truth" value={source === 'SHOPIFY' ? (profile ? 'Exact Phase 2 profile found' : 'NOT_READY · profile missing') : 'NOT_READY · exact Shopify economics unavailable until linked'}/></div>}
    </section>

    <section className="s-card p-6"><h2 className="font-semibold text-lg">2 · Campaign, economics, and tracking</h2>
      <div className="grid grid-cols-2 gap-4 mt-4"><label className="s-label">Campaign name<input className="s-input w-full mt-1" value={campaignName} onChange={e => { setCampaignName(e.target.value); mark(); }}/></label>
        <label className="s-label">Countries (2-letter, comma separated)<input className="s-input w-full mt-1" value={countries} onChange={e => { setCountries(e.target.value); mark(); }}/></label>
        <label className="s-label">Daily budget<input type="number" className="s-input w-full mt-1" value={dailyBudget} onChange={e => { setDailyBudget(e.target.value); mark(); }}/></label>
        <label className="s-label">Test days<input type="number" className="s-input w-full mt-1" value={testDays} onChange={e => { setTestDays(e.target.value); mark(); }}/></label>
        <label className="s-label">Currency<input className="s-input w-full mt-1" value={currency} maxLength={3} onChange={e => { setCurrency(e.target.value.toUpperCase()); mark(); }}/></label>
        <Row label="Planned total test budget" value={money(plannedBudget, currency)}/><label className="s-label">Facebook Page ID<input className="s-input w-full mt-1" value={pageId} onChange={e => { setPageId(e.target.value); mark(); }}/></label>
        <label className="s-label">Pixel / Dataset ID<input className="s-input w-full mt-1" value={conversionSourceId} onChange={e => { setConversionSourceId(e.target.value); mark(); }}/></label></div>
      <div className="grid grid-cols-4 gap-4 mt-5"><Row label="Selling price" value={money(profile?.selling_price, profile?.currency)}/><Row label="Variable cost" value={money(profile?.projected.variable_cost_before_ads, profile?.currency)}/><Row label="Contribution before ads" value={money(profile?.projected.contribution_before_ads, profile?.currency)}/><Row label="Break-even CPA / ROAS" value={`${money(profile?.projected.break_even_cpa, profile?.currency)} / ${profile?.projected.break_even_roas?.toFixed(2) ?? '—'}`}/><Row label="Target CPA / ROAS" value={`${money(profile?.projected.target_cpa, profile?.currency)} / ${profile?.projected.target_roas?.toFixed(2) ?? '—'}`}/><Row label="Tracking status" value={tracking?.status ?? 'MISSING'}/><Row label="Tracking checked" value={tracking?.checkedAt ?? '—'}/><Row label="Tracking freshness" value={tracking ? `${tracking.freshnessHours.toFixed(1)}h` : '—'}/></div>
    </section>

    <section className="s-card p-6"><h2 className="font-semibold text-lg">3 · Audience and placements strategy</h2>
      <div className="flex gap-2 my-4">{(['MODERN_BROAD', 'ADVANCED_MANUAL'] as const).map(value => <button key={value} className="s-pill" data-active={mode === value} onClick={() => { setMode(value); mark(); }}>{value === 'MODERN_BROAD' ? 'Modern broad (default)' : 'Advanced manual'}</button>)}</div>
      {mode === 'MODERN_BROAD' ? <div className="s-info"><strong>Advantage+ audience strategy:</strong> broad geo-only targeting. <strong>Advantage+ placements strategy:</strong> automatic; no placement arrays are sent. One ad set, minimal fragmentation. No unsupported “Advantage+ Sales Campaign” flag is claimed.</div> : <div className="grid grid-cols-2 gap-4"><label className="s-label">Age min<input type="number" className="s-input w-full mt-1" value={ageMin} onChange={e => { setAgeMin(e.target.value); mark(); }}/></label><label className="s-label">Age max<input type="number" className="s-input w-full mt-1" value={ageMax} onChange={e => { setAgeMax(e.target.value); mark(); }}/></label><div className="col-span-2 flex gap-4">{['feed', 'reels', 'stories'].map(value => <label key={value}><input type="checkbox" checked={placements.includes(value)} onChange={() => { setPlacements(current => current.includes(value) ? current.filter(item => item !== value) : [...current, value]); mark(); }}/> <span className="capitalize">{value}</span></label>)}</div></div>}
    </section>

    <section className="s-card p-6"><h2 className="font-semibold text-lg">4 · Image creative</h2><p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Images are supported. Cloudinary videos are deliberately excluded because this creation path does not upload/select a Meta video ID.</p>
      <div className="flex gap-2 my-4">{(['DIRECT_URL', 'CLOUDINARY'] as const).map(value => <button key={value} className="s-pill" data-active={creativeSource === value} onClick={() => { setCreativeSource(value); mark(); }}>{value === 'DIRECT_URL' ? 'Direct URL' : 'Cloudinary image library'}</button>)}</div>
      {creativeSource === 'DIRECT_URL' ? <div className="grid grid-cols-3 gap-4"><label className="s-label">Explicit creative ID<input className="s-input w-full mt-1" value={creativeId} onChange={e => { setCreativeId(e.target.value); mark(); }}/></label><label className="s-label">Explicit creative name<input className="s-input w-full mt-1" value={creativeName} onChange={e => { setCreativeName(e.target.value); mark(); }}/></label><label className="s-label">Direct image URL<input className="s-input w-full mt-1" value={creativeUrl} onChange={e => { setCreativeUrl(e.target.value); mark(); }}/></label></div> : <div className="grid grid-cols-4 gap-3 max-h-72 overflow-auto">{assets.map(item => <button type="button" key={item.public_id} onClick={() => { setAsset(item); mark(); }} className="text-left rounded-lg p-2" style={{ border: asset?.public_id === item.public_id ? '2px solid var(--accent)' : '1px solid var(--border)' }}>
        <div aria-label={item.public_id} className="w-full aspect-square rounded bg-cover bg-center" style={{ backgroundImage: `url(${JSON.stringify(item.secure_url)})` }}/><div className="text-xs mt-2 break-all">{item.public_id}</div></button>)}</div>}
      <div className="grid grid-cols-2 gap-4 mt-4"><label className="s-label col-span-2">Ad copy<textarea className="s-input w-full mt-1" rows={4} value={copy} onChange={e => { setCopy(e.target.value); mark(); }}/></label><label className="s-label">CTA<select className="s-input w-full mt-1" value={cta} onChange={e => { setCta(e.target.value); mark(); }}>{CTA_OPTIONS.map(value => <option key={value}>{value}</option>)}</select></label><Row label="Creative source / ID / name" value={`${creativeSource} · ${creativeSource === 'CLOUDINARY' ? asset?.public_id ?? '—' : creativeId || '—'} · ${imageName || '—'}`}/></div>
    </section>

    <section className="s-card p-6"><h2 className="font-semibold text-lg">5 · Final full review</h2>
      <div className="font-bold my-4 p-3 rounded" style={{ color: 'var(--danger)', border: '1px solid var(--danger)' }}>{WARNING}</div>
      <div className="grid grid-cols-3 gap-4"><Row label="Account" value={draft?.readiness.accountId ?? 'Save draft to resolve'}/><Row label="Product" value={source === 'SHOPIFY' ? shopifyProduct?.title : poolProduct?.product_name}/><Row label="Destination" value={destination}/><Row label="Creative" value={`${creativeSource} · ${imageName}`}/><Row label="Budget/day" value={money(Number(dailyBudget), currency)}/><Row label="Planned total test budget" value={money(plannedBudget, currency)}/><Row label="Economics" value={draft?.readiness.economics.status ?? (profile ? 'Profile found; save to validate' : 'NOT_READY')}/><Row label="Countries" value={countries}/><Row label="Objective / event" value="OUTCOME_SALES · PURCHASE"/><Row label="Pixel/Dataset ID" value={conversionSourceId}/><Row label="Audience" value={mode === 'MODERN_BROAD' ? 'Advantage+ strategy · broad geo-only' : `Manual age ${ageMin}-${ageMax}`}/><Row label="Placements" value={mode === 'MODERN_BROAD' ? 'Advantage+ strategy · automatic' : placements.join(', ')}/><Row label="UTM" value="utm_campaign=<campaign ID> · utm_content={{ad.id}}"/><Row label="Hierarchy" value="1 campaign · 1 ad set · 1 ad · all PAUSED"/><Row label="Draft" value={draft ? `${draft.id} · v${draft.version} · ${draft.status}${dirty ? ' · unsaved changes' : ''}` : 'Not saved'}/></div>
      <div className="mt-5"><div className="s-label">All blockers</div>{displayBlockers.length ? <ul className="list-disc pl-5 text-sm" style={{ color: 'var(--danger)' }}>{displayBlockers.map(item => <li key={item}>{item}</li>)}</ul> : <div className="text-sm" style={{ color: 'var(--success)' }}>No current blockers.</div>}</div>
      <div className="flex gap-3 mt-6 flex-wrap"><button className="s-btn s-btn-secondary" disabled={busy} onClick={() => void saveLocal().catch(e => setError(e instanceof Error ? e.message : 'Save failed'))}>{busy ? 'Working…' : 'Save Local Draft (no Meta writes)'}</button><button className="s-btn s-btn-primary" disabled={busy || requiredInputsMissing || (!dirty && draft?.readiness.status !== 'READY') || (!dirty && draft?.status === 'REVIEWED')} onClick={() => void finalizeReview()}>Finalize Review</button></div>
      {draft?.status === 'REVIEWED' && !dirty && <div className="mt-6 space-y-3"><label className="flex gap-2 items-start"><input type="checkbox" checked={reviewChecked} onChange={e => setReviewChecked(e.target.checked)}/><span>I reviewed the exact account, product, destination, creative, economics, tracking, budget, objective, purchase event, Pixel/Dataset, audience, placements, and UTM plan above.</span></label><label className="s-label">Type {CONFIRMATION}<input className="s-input w-full mt-1 font-mono" value={typedConfirmation} onChange={e => setTypedConfirmation(e.target.value)}/></label><button className="s-btn px-6 py-3 font-bold" style={{ background: '#ef4444', color: '#fff' }} disabled={busy || !reviewChecked || typedConfirmation !== CONFIRMATION} onClick={() => void createPaused()}>{busy ? 'Creating PAUSED objects…' : 'Create PAUSED in Meta'}</button><p className="text-xs" style={{ color: 'var(--text-muted)' }}>This is the only external-write action. There is no Publish Live action. Partial failures are recorded and never auto-retried.</p></div>}
    </section>
  </div>;
}
