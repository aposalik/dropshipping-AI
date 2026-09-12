'use client';
import { useState, useEffect, useRef } from 'react';
import { PRESETS, checkPaletteContrast, type PaletteRoles } from '@/lib/palette';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Template {
  id: number; name: string; zip_filename: string; status: string;
  section_count: number; spec_version: string | null; error: string | null;
  created_at: string; manifest: { crossCheckErrors: string[] } | null;
}

interface Store { id: number; name: string; shop_domain: string }
interface Product {
  id: number; shopifyId: number; title: string; status: string;
  price: string; variantCount: number; image: string | null;
  vendor: string; storeName: string; storeDomain: string; storeId: number;
}
interface Build {
  id: number; name: string; status: string; palette_id: string;
  product_title: string | null; draft_theme_id: string | null;
  preview_url: string | null; error: string | null; created_at: string;
}
interface BuildLog { id: number; step: string; level: string; message: string; created_at: string }

// ── Main Page ─────────────────────────────────────────────────────────────────

export default function StoreBuilderPage() {
  const { tx } = useTranslation();
  const [tab, setTab] = useState<'themes' | 'builds'>('themes');
  const { t } = useTranslation();

  return (
    <div>
      <TopBar title={t('storeBuilder.title')} subtitle={t('storeBuilder.subtitle')} />
      <div style={{ padding: 24 }}>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 4, marginBottom: 24, borderBottom: '1px solid var(--border)', paddingBottom: 0 }}>
        {(['themes', 'builds'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: '8px 18px', border: 'none', background: 'transparent',
            fontSize: 14, fontWeight: tab === t ? 700 : 400, cursor: 'pointer',
            color: tab === t ? 'var(--text)' : 'var(--text-muted)',
            borderBottom: tab === t ? '2px solid var(--accent)' : '2px solid transparent',
            marginBottom: -1,
          }}>
            {t === 'themes' ? tx("◫ Themes") : tx("▷ Builds")}
          </button>
        ))}
      </div>

      {tab === 'themes' ? <ThemesTab /> : <BuildsTab />}
      </div>
    </div>
  );
}

// ── Tab A: Themes ─────────────────────────────────────────────────────────────

function ThemesTab() {
  const { tx } = useTranslation();
  const [templates, setTemplates] = useState<Template[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { loadTemplates(); }, []);

  async function loadTemplates() {
    const res = await fetch('/api/store-builder/templates').then(r => r.json()) as Template[];
    setTemplates(Array.isArray(res) ? res : []);
  }

  async function upload(file: File) {
    if (!file.name.endsWith('.zip')) { setUploadMsg(tx('Must be a .zip file')); return; }
    setUploading(true);
    setUploadMsg(tx('Analyzing…'));
    const fd = new FormData();
    fd.append('file', file);
    fd.append('name', file.name.replace('.zip', ''));
    const res = await fetch('/api/store-builder/templates', { method: 'POST', body: fd });
    const data = await res.json();
    if (res.ok) {
      setUploadMsg(`${tx('Uploaded:')} ${data.name} (${data.section_count} ${tx('sections')})`);
      await loadTemplates();
    } else {
      setUploadMsg(`${tx('Error:')} ${data.error}`);
    }
    setUploading(false);
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: 24, alignItems: 'start' }}>
      {/* Upload */}
      <Card title={tx("Upload Master Theme")}>
        <div
          onClick={() => fileRef.current?.click()}
          onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) upload(f); }}
          onDragOver={e => e.preventDefault()}
          style={{
            border: '2px dashed var(--border)', borderRadius: 10, padding: '28px 20px',
            textAlign: 'center', cursor: 'pointer', background: 'var(--surface-2)', marginBottom: 14,
          }}
        >
          <div style={{ fontSize: 32, marginBottom: 8 }}>◫</div>
          <div style={{ fontSize: 13, fontWeight: 600 }}><StaticText text={"Drop master theme .zip here"} /></div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
            <StaticText text={"Must contain assets/template-spec.json"} /></div>
          <input ref={fileRef} type="file" accept=".zip" style={{ display: 'none' }}
            onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
        </div>
        {uploadMsg && (
          <div style={{
            padding: '8px 12px', borderRadius: 6, fontSize: 12,
            background: uploadMsg.startsWith(tx('Error:')) ? 'rgba(248,113,113,0.1)' : 'rgba(52,211,153,0.1)',
            color: uploadMsg.startsWith(tx('Error:')) ? 'var(--danger)' : 'var(--success)',
            border: `1px solid ${uploadMsg.startsWith(tx('Error:')) ? 'rgba(248,113,113,0.3)' : 'rgba(52,211,153,0.3)'}`,
          }}>{uploading ? tx("Analyzing…") : uploadMsg}</div>
        )}
      </Card>

      {/* Template list */}
      <div>
        {templates.length === 0 ? (
          <Empty icon="◫" text="No master themes uploaded yet" sub="Upload a theme ZIP to get started" />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {templates.map(t => <TemplateCard key={t.id} template={t} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function TemplateCard({ template: t }: { template: Template }) {
  const { locale } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const statusColor = t.status === 'ready' ? 'var(--success)' : t.status === 'invalid' ? 'var(--danger)' : 'var(--text-muted)';
  const statusIcon = t.status === 'ready' ? '✓' : t.status === 'invalid' ? '✗' : '⟳';

  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{t.name}</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
            {t.section_count} {' '}<StaticText text={"sections · spec v"} />{t.spec_version ?? '?'} · {new Date(t.created_at).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')}
          </div>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, color: statusColor }}>
          {statusIcon} {t.status}
        </span>
        <button onClick={() => setExpanded(!expanded)} style={iconBtnStyle}>
          {expanded ? '▲' : '▼'}
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
          {t.error && (
            <div style={{ fontSize: 12, color: 'var(--danger)', marginBottom: 10, lineHeight: 1.5 }}>
              {t.error}
            </div>
          )}
          {t.manifest?.crossCheckErrors && t.manifest.crossCheckErrors.length > 0 && (
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase' }}>
                <StaticText text={"Drift warnings ("} />{t.manifest.crossCheckErrors.length})
              </div>
              {t.manifest.crossCheckErrors.slice(0, 8).map((e, i) => (
                <div key={i} style={{ fontSize: 11, color: 'var(--danger)', lineHeight: 1.5 }}>• {e}</div>
              ))}
            </div>
          )}
          {t.status === 'ready' && (
            <div style={{ fontSize: 12, color: 'var(--success)' }}>
              <StaticText text={"✓ All sections and fields verified against template-spec.json"} /></div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Tab B: Builds ─────────────────────────────────────────────────────────────

const WIZARD_STEPS = ['Store', 'Product', 'Template', 'Palette', 'Build'];

function BuildsTab() {
  const { locale, tx } = useTranslation();
  const [step, setStep] = useState(0);
  const [builds, setBuilds] = useState<Build[]>([]);
  const [activeBuild, setActiveBuild] = useState<number | null>(null);

  // Wizard state
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStore, setSelectedStore] = useState<Store | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [readiness, setReadiness] = useState<{ ok: boolean; issues: string[] } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);
  const [selectedPaletteId, setSelectedPaletteId] = useState(PRESETS[0].id);
  const [customRoles, setCustomRoles] = useState<Partial<PaletteRoles>>({});
  const [contrastErrors, setContrastErrors] = useState<{ pair: string; ratio: number }[]>([]);
  const [brandName, setBrandName] = useState('');
  const [building, setBuilding] = useState(false);
  const [buildLogs, setBuildLogs] = useState<BuildLog[]>([]);
  const [buildResult, setBuildResult] = useState<Build | null>(null);
  const [buildError, setBuildError] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => setStores(Array.isArray(d) ? d : []));
    fetch('/api/store-builder/templates').then(r => r.json()).then(d => {
      const arr = (Array.isArray(d) ? d : []) as Template[];
      setTemplates(arr.filter(t => t.status === 'ready'));
      if (arr.filter(t => t.status === 'ready').length > 0) setSelectedTemplate(arr.filter(t => t.status === 'ready')[0]);
    });
    loadBuilds();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  function stopPolling() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  }

  async function responseError(res: Response, fallback: string): Promise<string> {
    try {
      const data = await res.json() as { error?: string };
      return data.error || `${fallback} (HTTP ${res.status})`;
    } catch {
      return `${fallback} (HTTP ${res.status})`;
    }
  }

  async function pollBuild(buildId: number) {
    try {
      const res = await fetch(`/api/store-builder/builds/${buildId}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(await responseError(res, 'Could not load build progress'));
      const { build: b, logs } = await res.json() as { build: Build; logs: BuildLog[] };
      setBuildLogs(logs);
      setBuildError('');
      if (b.status === 'done' || b.status === 'failed') {
        stopPolling();
        setBuildResult(b);
        setBuilding(false);
        await loadBuilds();
      }
    } catch (err) {
      // Keep polling after a transient database/network failure, but make the
      // problem visible instead of leaving a silent spinner.
      setBuildError(err instanceof Error ? err.message : String(err));
    }
  }

  function beginPolling(buildId: number) {
    stopPolling();
    void pollBuild(buildId);
    pollRef.current = setInterval(() => { void pollBuild(buildId); }, 2000);
  }

  async function runExistingBuild(build: Build) {
    setBuilding(true);
    setBuildLogs([]);
    setBuildResult(null);
    setBuildError(tx('Starting build…'));
    setActiveBuild(build.id);

    try {
      const runRes = await fetch(`/api/store-builder/builds/${build.id}/run`, { method: 'POST' });
      if (!runRes.ok) throw new Error(await responseError(runRes, 'Build could not start'));
      beginPolling(build.id);
    } catch (err) {
      stopPolling();
      const message = err instanceof Error ? err.message : String(err);
      setBuildError(message);
      setBuildResult({ ...build, status: 'failed', error: message });
      setBuilding(false);
      await loadBuilds();
    }
  }

  async function loadBuilds() {
    const res = await fetch('/api/store-builder/builds').then(r => r.json()) as Build[];
    setBuilds(Array.isArray(res) ? res : []);
  }

  async function selectStore(store: Store) {
    setSelectedStore(store);
    setProducts([]);
    setSelectedProduct(null);
    setReadiness(null);

    const res = await fetch(`/api/shopify/products?store_id=${store.id}`).then(r => r.json()) as { products: Product[] };
    setProducts(res.products ?? []);
  }

  function selectProduct(p: Product) {
    setSelectedProduct(p);
    // Pre-fill brand name from vendor; user can override in the Review step
    if (!brandName) setBrandName(p.vendor || '');
    // Product Readiness check
    const issues: string[] = [];
    if (p.status !== 'active') issues.push(`${tx("Product is")} ${tx(p.status)} — ${tx("must be active")}`);
    if (!p.image) issues.push(tx('No product images — the theme is image-led'));
    if (p.variantCount === 0) issues.push(tx('No available variants'));
    setReadiness({ ok: issues.length === 0, issues });
  }

  function selectPalette(id: string) {
    setSelectedPaletteId(id);
    if (id !== 'custom') setContrastErrors([]);
  }

  function updateCustomRole(key: keyof PaletteRoles, val: string) {
    const next = { ...customRoles, [key]: val };
    setCustomRoles(next);
    const roles = { ...PRESETS[0].roles, ...next };
    setContrastErrors(checkPaletteContrast(roles as PaletteRoles));
  }

  async function startBuild() {
    if (!selectedStore || !selectedProduct || !selectedTemplate) return;
    setBuilding(true);
    setBuildLogs([]);
    setBuildResult(null);
    setBuildError(tx('Creating build…'));

    // Create build record
    const palette = selectedPaletteId === 'custom'
      ? { paletteId: 'custom', customPalette: { ...PRESETS[0].roles, ...customRoles } }
      : { paletteId: selectedPaletteId };

    const createRes = await fetch('/api/store-builder/builds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopId: selectedStore.id,
        productShopifyId: String(selectedProduct.shopifyId),
        productHandle: selectedProduct.id.toString(),
        productTitle: selectedProduct.title,
        templateId: selectedTemplate.id,
        brandName: brandName.trim() || selectedProduct.vendor || selectedProduct.title,
        ...palette,
      }),
    });
    if (!createRes.ok) {
      setBuildError(await responseError(createRes, tx('Build record could not be created')));
      setBuilding(false);
      return;
    }
    const build = await createRes.json() as Build;

    setActiveBuild(build.id);
    await loadBuilds();
    await runExistingBuild(build);
  }

  const filteredProducts = products.filter(p =>
    !productSearch || p.title.toLowerCase().includes(productSearch.toLowerCase())
  );

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: 24, alignItems: 'start' }}>
      {/* Left: Wizard */}
      <div>
        {/* Step progress */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 28 }}>
          {WIZARD_STEPS.map((label, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center' }}>
              <div style={{
                width: 28, height: 28, borderRadius: '50%', display: 'flex', alignItems: 'center',
                justifyContent: 'center', fontSize: 12, fontWeight: 700,
                background: i < step ? 'var(--success)' : i === step ? 'var(--accent)' : 'var(--surface-2)',
                color: i <= step ? '#fff' : 'var(--text-muted)',
                border: `2px solid ${i <= step ? 'transparent' : 'var(--border)'}`,
              }}>
                {i < step ? '✓' : i + 1}
              </div>
              <div style={{ fontSize: 12, marginLeft: 6, color: i === step ? 'var(--text)' : 'var(--text-muted)', fontWeight: i === step ? 600 : 400 }}>
                {tx(label)}
              </div>
              {i < WIZARD_STEPS.length - 1 && (
                <div style={{ width: 32, height: 1, background: 'var(--border)', margin: '0 8px' }} />
              )}
            </div>
          ))}
        </div>

        {/* Step 0: Store */}
        {step === 0 && (
          <Card title={tx("1. Select Store")}>
            {stores.length === 0 ? (
              <div style={{ color: 'var(--danger)', fontSize: 13 }}><StaticText text={"No stores connected — add one in Settings"} /></div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {stores.map(s => (
                  <button key={s.id} onClick={() => { selectStore(s); setStep(1); }} style={{
                    padding: '12px 16px', borderRadius: 8, border: '1px solid var(--border)',
                    background: 'var(--surface-2)', cursor: 'pointer', textAlign: 'left',
                    display: 'flex', alignItems: 'center', gap: 10,
                  }}>
                    <span style={{ fontSize: 16 }}>◉</span>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.shop_domain}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </Card>
        )}

        {/* Step 1: Product */}
        {step === 1 && (
          <Card title={`2. ${tx("Pick a Product")} — ${selectedStore?.name}`}>
            <input
              placeholder={tx("Search products…")}
              value={productSearch}
              onChange={e => setProductSearch(e.target.value)}
              style={{ ...inputStyle, marginBottom: 14 }}
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 400, overflowY: 'auto' }}>
              {filteredProducts.map(p => {
                const isSelected = selectedProduct?.shopifyId === p.shopifyId;
                return (
                  <button key={p.shopifyId} onClick={() => selectProduct(p)} style={{
                    display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px',
                    borderRadius: 8, border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
                    background: isSelected ? 'rgba(140,180,61,0.08)' : 'var(--surface-2)',
                    cursor: 'pointer', textAlign: 'left',
                  }}>
                    {p.image && <img src={p.image} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 6 }} />}
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{p.title}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        ${p.price} · {p.variantCount} {' '}<StaticText text={"variants ·"} /><span style={{ color: p.status === 'active' ? 'var(--success)' : 'var(--danger)', marginLeft: 4 }}>{p.status}</span>
                      </div>
                    </div>
                    {isSelected && <span style={{ color: 'var(--accent)' }}>✓</span>}
                  </button>
                );
              })}
            </div>

            {readiness && (
              <div style={{
                marginTop: 14, padding: '10px 14px', borderRadius: 8,
                background: readiness.ok ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                border: `1px solid ${readiness.ok ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}`,
              }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: readiness.ok ? 'var(--success)' : 'var(--danger)', marginBottom: 4 }}>
                  {readiness.ok ? tx("✓ Product Readiness: OK") : tx("✗ Product Readiness: Issues found")}
                </div>
                {readiness.issues.map((i, idx) => (
                  <div key={idx} style={{ fontSize: 12, color: 'var(--danger)' }}>• {i}</div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button onClick={() => setStep(0)} style={secondaryBtnStyle}><StaticText text={"← Back"} /></button>
              <button
                onClick={() => setStep(2)}
                disabled={!selectedProduct || !readiness?.ok}
                style={{ ...primaryBtnStyle, opacity: (!selectedProduct || !readiness?.ok) ? 0.5 : 1 }}
              ><StaticText text={"Next →"} /></button>
            </div>
          </Card>
        )}

        {/* Step 2: Template */}
        {step === 2 && (
          <Card title={tx("3. Master Theme Template")}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.5 }}>
              <StaticText text={"The full theme ZIP is uploaded directly to Shopify — no source theme needed."} /></div>

            {templates.length === 0 ? (
              <div style={{ color: 'var(--danger)', fontSize: 13, marginBottom: 14 }}>
                <StaticText text={"No ready templates — upload one in the Themes tab first."} /></div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                {templates.map(t => (
                  <button key={t.id} onClick={() => setSelectedTemplate(t)} style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    padding: '12px 14px', borderRadius: 8,
                    border: `1px solid ${selectedTemplate?.id === t.id ? 'var(--accent)' : 'var(--border)'}`,
                    background: selectedTemplate?.id === t.id ? 'rgba(140,180,61,0.08)' : 'var(--surface-2)',
                    cursor: 'pointer', textAlign: 'left',
                  }}>
                    <span style={{ fontSize: 18 }}>◫</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>{t.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                        {t.section_count} {' '}<StaticText text={"sections · spec v"} />{t.spec_version ?? '?'}
                      </div>
                    </div>
                    {selectedTemplate?.id === t.id && <span style={{ color: 'var(--accent)', fontWeight: 700 }}>✓</span>}
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setStep(1)} style={secondaryBtnStyle}><StaticText text={"← Back"} /></button>
              <button onClick={() => setStep(3)} disabled={!selectedTemplate}
                style={{ ...primaryBtnStyle, opacity: !selectedTemplate ? 0.5 : 1 }}>
                <StaticText text={"Next →"} /></button>
            </div>
          </Card>
        )}

        {/* Step 3: Palette */}
        {step === 3 && (
          <Card title={tx("4. Color Palette")}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              {PRESETS.map(p => (
                <button key={p.id} onClick={() => selectPalette(p.id)} style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                  borderRadius: 8, border: `1px solid ${selectedPaletteId === p.id ? 'var(--accent)' : 'var(--border)'}`,
                  background: selectedPaletteId === p.id ? 'rgba(140,180,61,0.08)' : 'var(--surface-2)',
                  cursor: 'pointer', textAlign: 'left',
                }}>
                  <div style={{ display: 'flex', gap: 3 }}>
                    {[p.roles.surface, p.roles.accent, p.roles.heading].map((c, i) => (
                      <div key={i} style={{ width: 16, height: 16, borderRadius: 4, background: c, border: '1px solid rgba(0,0,0,0.1)' }} />
                    ))}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 500 }}>{tx(p.name)}</span>
                  {selectedPaletteId === p.id && <span style={{ marginLeft: 'auto', color: 'var(--accent)' }}>✓</span>}
                </button>
              ))}
              <button onClick={() => selectPalette('custom')} style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                borderRadius: 8, border: `1px solid ${selectedPaletteId === 'custom' ? 'var(--accent)' : 'var(--border)'}`,
                background: selectedPaletteId === 'custom' ? 'rgba(140,180,61,0.08)' : 'var(--surface-2)',
                cursor: 'pointer', textAlign: 'left',
              }}>
                <span style={{ fontSize: 13, fontWeight: 500 }}><StaticText text={"+ Custom colors"} /></span>
              </button>
            </div>

            {selectedPaletteId === 'custom' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 14 }}>
                {(Object.keys(PRESETS[0].roles) as (keyof PaletteRoles)[]).map(key => (
                  <div key={key}>
                    <Label>{key}</Label>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input type="color"
                        value={(customRoles[key] ?? PRESETS[0].roles[key]) as string}
                        onChange={e => updateCustomRole(key, e.target.value)}
                        style={{ width: 36, height: 30, padding: 2, borderRadius: 4, border: '1px solid var(--border)', cursor: 'pointer' }}
                      />
                      <input type="text"
                        value={(customRoles[key] ?? PRESETS[0].roles[key]) as string}
                        onChange={e => updateCustomRole(key, e.target.value)}
                        style={{ ...inputStyle, flex: 1, fontFamily: 'monospace', fontSize: 12 }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {contrastErrors.length > 0 && (
              <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)', marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--danger)', marginBottom: 4 }}><StaticText text={"WCAG AA contrast failures"} /></div>
                {contrastErrors.map((e, i) => (
                  <div key={i} style={{ fontSize: 12, color: 'var(--danger)' }}>• {e.pair}: {e.ratio}<StaticText text={":1 (need 4.5:1)"} /></div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setStep(2)} style={secondaryBtnStyle}><StaticText text={"← Back"} /></button>
              <button onClick={() => setStep(4)} disabled={contrastErrors.length > 0}
                style={{ ...primaryBtnStyle, opacity: contrastErrors.length > 0 ? 0.5 : 1 }}>
                <StaticText text={"Next →"} /></button>
            </div>
          </Card>
        )}

        {/* Step 4: Build */}
        {step === 4 && (
          <Card title={tx("5. Review & Build")}>
            <div style={{ marginBottom: 20 }}>
              <Label><StaticText text={"Brand name"} /></Label>
              <input
                value={brandName}
                onChange={e => setBrandName(e.target.value)}
                placeholder={selectedProduct?.vendor || selectedProduct?.title || 'Your brand name'}
                style={{ ...inputStyle, marginBottom: 6 }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                <StaticText text={"Written to store headers, comparison table, and footer — replaces the store handle fallback."} /></div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 20 }}>
              <SummaryRow label={tx("Store")} value={selectedStore?.name ?? '—'} />
              <SummaryRow label={tx("Product")} value={selectedProduct?.title ?? '—'} />
              <SummaryRow label={tx("Template")} value={selectedTemplate?.name ?? '—'} />
              <SummaryRow label={tx("Palette")} value={tx(PRESETS.find(p => p.id === selectedPaletteId)?.name ?? 'Custom')} />
            </div>

            <div style={{
              padding: '12px 14px', borderRadius: 8, marginBottom: 16,
              background: 'rgba(140,180,61,0.06)', border: '1px solid rgba(140,180,61,0.2)',
              fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6,
            }}>
              <StaticText text={"Complete AI build: palette, product-specific copy, reviews, FAQ, and other supported theme sections are generated before upload."} /></div>

            {building && (
              <div style={{
                background: 'var(--surface-2)', borderRadius: 8, padding: 12,
                fontFamily: 'monospace', fontSize: 11, lineHeight: 1.7,
                maxHeight: 220, overflowY: 'auto', marginBottom: 14,
                border: '1px solid var(--border)',
              }}>
                {buildLogs.length === 0 ? (
                  <div style={{ color: 'var(--text-muted)' }}>{buildError || tx("Starting build…")}</div>
                ) : buildLogs.map(l => (
                    <div key={l.id} style={{ color: l.level === 'error' ? 'var(--danger)' : l.level === 'warn' ? '#f5a623' : 'var(--text-muted)' }}>
                      <span style={{ opacity: 0.5 }}>[{l.step}]</span> {l.message}
                    </div>
                  ))}
              </div>
            )}

            {!building && buildError && !buildResult && (
              <div style={{
                padding: '10px 12px', borderRadius: 8, marginBottom: 14,
                background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)',
                color: 'var(--danger)', fontSize: 12,
              }}>✗ {buildError}</div>
            )}

            {buildResult && (
              <div style={{
                padding: '12px 14px', borderRadius: 8, marginBottom: 14,
                background: buildResult.status === 'done' ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                border: `1px solid ${buildResult.status === 'done' ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}`,
              }}>
                {buildResult.status === 'done' ? (
                  <>
                    <div style={{ fontWeight: 700, color: 'var(--success)', marginBottom: 8 }}><StaticText text={"Build complete"} /></div>
                    <a href={buildResult.preview_url!} target="_blank" rel="noreferrer" style={{
                      display: 'inline-block', padding: '8px 16px', background: 'var(--success)',
                      color: '#fff', borderRadius: 6, fontSize: 13, fontWeight: 600, textDecoration: 'none',
                    }}><StaticText text={"Open in Shopify Theme Editor →"} /></a>
                  </>
                ) : (
                  <div style={{ color: 'var(--danger)', fontSize: 13 }}>✗ {buildResult.error}</div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setStep(3)} disabled={building} style={secondaryBtnStyle}><StaticText text={"← Back"} /></button>
              <button onClick={startBuild} disabled={building || !!buildResult?.status}
                style={{ ...primaryBtnStyle, opacity: building ? 0.7 : 1 }}>
                {building ? tx("⟳ Building…") : tx("Build Theme →")}
              </button>
            </div>
          </Card>
        )}
      </div>

      {/* Right: Past builds */}
      <div>
        <Card title={tx("Past Builds")}>
          {builds.length === 0 ? (
            <Empty icon="▷" text="No builds yet" sub="Complete the wizard to create your first build" />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {builds.map(b => (
                <div key={b.id} onClick={() => setActiveBuild(activeBuild === b.id ? null : b.id)}
                  style={{
                    padding: '10px 12px', borderRadius: 8, cursor: 'pointer',
                    border: `1px solid ${activeBuild === b.id ? 'var(--accent)' : 'var(--border)'}`,
                    background: activeBuild === b.id ? 'rgba(140,180,61,0.06)' : 'var(--surface-2)',
                  }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>{b.product_title ?? b.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{new Date(b.created_at).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')}</div>
                    </div>
                    <StatusBadge status={b.status} />
                  </div>
                  {b.status === 'done' && b.preview_url && (
                    <a href={b.preview_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
                      style={{ display: 'inline-block', marginTop: 6, fontSize: 11, color: 'var(--accent)', textDecoration: 'none' }}>
                      <StaticText text={"Open in Editor →"} /></a>
                  )}
                  {b.status === 'failed' && b.error && (
                    <div style={{ marginTop: 6, fontSize: 11, color: 'var(--danger)' }}>{b.error.slice(0, 100)}</div>
                  )}
                  {(b.status === 'pending' || b.status === 'failed') && !building && (
                    <button
                      onClick={e => { e.stopPropagation(); setStep(4); void runExistingBuild(b); }}
                      style={{ ...secondaryBtnStyle, padding: '6px 10px', marginTop: 8, fontSize: 11 }}
                    ><StaticText text={"Retry build"} /></button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// ── Shared components ─────────────────────────────────────────────────────────

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 16, color: 'var(--text)' }}><StaticText text={title} /></div>
      {children}
    </div>
  );
}

function Empty({ icon, text, sub }: { icon: string; text: string; sub: string }) {
  return (
    <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
      <div style={{ fontSize: 36, marginBottom: 12 }}>{icon}</div>
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}><StaticText text={text} /></div>
      <div style={{ fontSize: 12 }}><StaticText text={sub} /></div>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{children}</div>;
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
      <span style={{ color: 'var(--text-muted)' }}><StaticText text={label} /></span>
      <span style={{ fontWeight: 600 }}>{value}</span>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const { tx } = useTranslation();
  const map: Record<string, [string, string]> = {
    done:    ['var(--success)',     '✓ Done'],
    failed:  ['var(--danger)',      '✗ Failed'],
    running: ['#f5a623',            '⟳ Running'],
    pending: ['var(--text-muted)', '· Pending'],
  };
  const [color, label] = map[status] ?? ['var(--text-muted)', status];
  return <span style={{ fontSize: 11, fontWeight: 700, color }}>{tx(label)}</span>;
}

// ── Styles ────────────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '8px 12px', borderRadius: 8,
  background: 'var(--surface-2)', border: '1px solid var(--border)',
  color: 'var(--text)', fontSize: 13, outline: 'none',
};

const primaryBtnStyle: React.CSSProperties = {
  flex: 1, padding: '10px 18px', background: 'var(--accent)', color: '#fff',
  border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer',
};

const secondaryBtnStyle: React.CSSProperties = {
  padding: '10px 18px', background: 'var(--surface-2)', color: 'var(--text-muted)',
  border: '1px solid var(--border)', borderRadius: 8, fontSize: 13, cursor: 'pointer',
};

const iconBtnStyle: React.CSSProperties = {
  padding: '4px 8px', background: 'transparent', border: 'none',
  color: 'var(--text-muted)', cursor: 'pointer', fontSize: 12,
};
