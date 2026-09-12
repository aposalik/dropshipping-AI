'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation, type Locale } from '@/lib/i18n';

const STORAGE_KEY = 'sellora.setupHelp.seen.v2';
const PROGRESS_KEY = 'sellora.setupHelp.progress.v2';

type Bilingual = { en: string; tr: string };

interface StepLink {
  label: Bilingual;
  href: string;
}

interface Step {
  id: string;
  title: Bilingual;
  goal: Bilingual;
  actions: Bilingual[];
  links: StepLink[];
  doneWhen: Bilingual;
  tip?: Bilingual;
}

const UI: Record<'title' | 'subtitle' | 'progress' | 'step' | 'of' | 'do' | 'linksHeader' | 'doneWhen' | 'watchOut' | 'iFinished' | 'previous' | 'next' | 'finish' | 'close' | 'savedLocally', Bilingual> = {
  title: { en: 'Ad Manager Setup Help', tr: 'Reklam Yöneticisi Kurulum Yardımı' },
  subtitle: { en: 'From zero to your first PAUSED campaign', tr: 'Sıfırdan ilk DURDURULMUŞ kampanyaya' },
  progress: { en: 'steps done', tr: 'adım tamamlandı' },
  step: { en: 'Step', tr: 'Adım' },
  of: { en: 'of', tr: '/' },
  do: { en: 'Do this', tr: 'Şunu yap' },
  linksHeader: { en: 'Links', tr: 'Bağlantılar' },
  doneWhen: { en: 'Done when', tr: 'Şu olunca tamam' },
  watchOut: { en: 'Watch out', tr: 'Dikkat' },
  iFinished: { en: 'I finished this step', tr: 'Bu adımı tamamladım' },
  previous: { en: '← Previous', tr: '← Önceki' },
  next: { en: 'Next →', tr: 'Sonraki →' },
  finish: { en: 'Finish', tr: 'Bitir' },
  close: { en: 'Close', tr: 'Kapat' },
  savedLocally: { en: 'Progress is saved on this device only.', tr: 'İlerleme sadece bu cihazda kaydedilir.' },
};

const STEPS: Step[] = [
  {
    id: 'ad-account',
    title: {
      en: '1. Create an Ad Account',
      tr: '1. Reklam Hesabı Oluştur',
    },
    goal: {
      en: 'This is where campaigns live and where spending is billed.',
      tr: 'Kampanyalar bu hesapta çalışır ve harcamalar buraya faturalandırılır.',
    },
    actions: [
      { en: 'Open Business Settings → Accounts → Ad Accounts.', tr: 'Business Settings → Hesaplar → Reklam Hesapları’nı aç.' },
      { en: 'Click Add → Create a new ad account.', tr: 'Ekle → Yeni reklam hesabı oluştur’a tıkla.' },
      { en: 'Enter name, time zone, and currency. These cannot be changed later.', tr: 'İsim, saat dilimi ve para birimini gir. Bunlar sonradan değiştirilemez.' },
      { en: 'Assign it to your Business Portfolio.', tr: 'Hesabı işletme portföyüne ata.' },
      { en: 'Assign yourself as Admin.', tr: 'Kendini Yönetici olarak ata.' },
      { en: 'Add a payment method in Payment settings.', tr: 'Ödeme ayarlarından ödeme yöntemi ekle.' },
      { en: 'Copy the numeric Ad Account ID (e.g. 1234567890, no "act_" prefix).', tr: 'Sayısal Reklam Hesabı Kimliğini kopyala (örn. 1234567890, "act_" olmadan).' },
    ],
    links: [
      { label: { en: 'Business Settings → Ad Accounts', tr: 'Business Settings → Reklam Hesapları' }, href: 'https://business.facebook.com/settings/ad-accounts' },
      { label: { en: 'Payment settings', tr: 'Ödeme ayarları' }, href: 'https://business.facebook.com/billing_hub/payment_settings' },
    ],
    doneWhen: {
      en: 'The ad account appears in Business Settings and shows a valid payment method.',
      tr: 'Reklam hesabı Business Settings’te görünür ve geçerli bir ödeme yöntemi vardır.',
    },
    tip: {
      en: 'Sellora needs the numeric ID only. Do not include "act_".',
      tr: 'Sellora sadece sayısal Kimlik ister. "act_" ekleme.',
    },
  },
  {
    id: 'pixel-dataset',
    title: {
      en: '2. Create a Pixel / Dataset',
      tr: '2. Piksel / Veri Kümesi Oluştur',
    },
    goal: {
      en: 'The Pixel (a.k.a. Dataset) tells Meta which website events happened, so it can optimize for Purchase.',
      tr: 'Piksel (Veri Kümesi), sitedeki olayları Meta’ya bildirir; böylece Meta Satın Alma için optimize edebilir.',
    },
    actions: [
      { en: 'Open Events Manager → Connect Data Sources → Web.', tr: 'Events Manager → Veri Kaynaklarını Bağla → Web’i aç.' },
      { en: 'Choose Meta Pixel and name it after your store.', tr: 'Meta Piksel’i seç ve mağaza adını ver.' },
      { en: 'Copy the numeric Pixel/Dataset ID.', tr: 'Sayısal Piksel/Veri Kümesi Kimliğini kopyala.' },
      { en: 'Assign the Pixel to your Business Portfolio and to the ad account (Business Settings → Data Sources → Pixels → Assign Assets).', tr: 'Pikseli işletme portföyüne ve reklam hesabına ata (Business Settings → Veri Kaynakları → Pikseller → Varlıkları Ata).' },
    ],
    links: [
      { label: { en: 'Events Manager', tr: 'Events Manager' }, href: 'https://business.facebook.com/events_manager2/' },
      { label: { en: 'Business Settings → Pixels', tr: 'Business Settings → Pikseller' }, href: 'https://business.facebook.com/settings/pixels' },
    ],
    doneWhen: {
      en: 'The Pixel is listed in Business Settings and assigned to the ad account.',
      tr: 'Piksel Business Settings’te listelenir ve reklam hesabına atanmıştır.',
    },
  },
  {
    id: 'shopify-meta-channel',
    title: {
      en: '3. Connect Shopify to Meta',
      tr: '3. Shopify’ı Meta’ya Bağla',
    },
    goal: {
      en: 'This installs the Pixel on your store and lets Shopify send Purchase events to Meta correctly.',
      tr: 'Bu adım Pikseli mağazana kurar ve Shopify’ın Satın Alma olaylarını Meta’ya doğru şekilde göndermesini sağlar.',
    },
    actions: [
      { en: 'In Shopify Admin → Sales channels, add "Facebook & Instagram".', tr: 'Shopify Admin → Satış Kanalları’ndan "Facebook & Instagram"’ı ekle.' },
      { en: 'Sign in with the personal Facebook account that owns the Business Portfolio.', tr: 'İşletme portföyünün sahibi olan kişisel Facebook hesabıyla giriş yap.' },
      { en: 'Select the correct Business Portfolio, Page, Ad Account, and Pixel/Dataset.', tr: 'Doğru işletme portföyü, Sayfa, Reklam Hesabı ve Piksel/Veri Kümesi’ni seç.' },
      { en: 'Accept the data sharing options and finish setup.', tr: 'Veri paylaşımı seçeneklerini kabul et ve kurulumu tamamla.' },
      { en: 'Fire a test Purchase and confirm it appears in Events Manager under Purchase events.', tr: 'Bir test Satın Alma yap ve Events Manager’da Satın Alma olayında göründüğünü doğrula.' },
    ],
    links: [
      { label: { en: 'Shopify Sales Channels', tr: 'Shopify Satış Kanalları' }, href: 'https://admin.shopify.com/settings/apps' },
      { label: { en: 'Events Manager (verify events)', tr: 'Events Manager (olayları doğrula)' }, href: 'https://business.facebook.com/events_manager2/' },
    ],
    doneWhen: {
      en: 'Events Manager shows recent Purchase events with revenue attached.',
      tr: 'Events Manager, gelir bilgisi olan yeni Satın Alma olaylarını gösterir.',
    },
    tip: {
      en: 'If Purchase events do not appear, ads cannot be optimized. Do not skip verifying this.',
      tr: 'Satın Alma olayları görünmüyorsa reklamlar optimize edilemez. Bu doğrulamayı atlama.',
    },
  },
  {
    id: 'meta-app',
    title: {
      en: '4. Create a Meta App (for the API token)',
      tr: '4. Meta Uygulaması Oluştur (API token için)',
    },
    goal: {
      en: 'Sellora talks to Meta through an app. Without an app, no System User token will work.',
      tr: 'Sellora, Meta ile bir uygulama üzerinden konuşur. Uygulama olmadan Sistem Kullanıcısı token’ı çalışmaz.',
    },
    actions: [
      { en: 'Open Meta for Developers → My Apps → Create App.', tr: 'Meta for Developers → Uygulamalarım → Uygulama Oluştur’u aç.' },
      { en: 'Choose "Business" as the use case.', tr: 'Kullanım amacı olarak "İşletme"yi seç.' },
      { en: 'Attach the app to your Business Portfolio.', tr: 'Uygulamayı işletme portföyüne bağla.' },
      { en: 'Add the Marketing API product.', tr: 'Marketing API ürününü ekle.' },
      { en: 'In App Settings → Basic, verify the app is Live (or usable with your System User).', tr: 'Uygulama Ayarları → Temel’de uygulamanın Yayında olduğunu (veya Sistem Kullanıcı’n ile kullanılabildiğini) doğrula.' },
    ],
    links: [
      { label: { en: 'Meta for Developers → My Apps', tr: 'Meta for Developers → Uygulamalarım' }, href: 'https://developers.facebook.com/apps/' },
      { label: { en: 'Create a new app', tr: 'Yeni uygulama oluştur' }, href: 'https://developers.facebook.com/apps/create/' },
    ],
    doneWhen: {
      en: 'The app appears on developers.facebook.com and in Business Settings → Accounts → Apps.',
      tr: 'Uygulama developers.facebook.com’da ve Business Settings → Hesaplar → Uygulamalar’da görünür.',
    },
  },
  {
    id: 'system-user',
    title: {
      en: '5. Create a System User and assign assets',
      tr: '5. Sistem Kullanıcısı Oluştur ve Varlıkları Ata',
    },
    goal: {
      en: 'The System User is a server-to-server identity that will hold Sellora’s token.',
      tr: 'Sistem Kullanıcısı, Sellora’nın token’ını tutacak sunucudan sunucuya bir kimliktir.',
    },
    actions: [
      { en: 'Open Business Settings → Users → System Users.', tr: 'Business Settings → Kullanıcılar → Sistem Kullanıcıları’nı aç.' },
      { en: 'Click Add. Name it "Sellora". Role: Admin. Create.', tr: 'Ekle’ye tıkla. Adı "Sellora" yap. Rol: Yönetici. Oluştur.' },
      { en: 'Click Assign Assets and assign:', tr: 'Varlık Ata’ya tıkla ve şunları ata:' },
      { en: '• Apps → your Meta app → Full Control.', tr: '• Uygulamalar → Meta uygulaman → Tam Kontrol.' },
      { en: '• Ad Accounts → your ad account → Manage Campaigns (or Full Control).', tr: '• Reklam Hesapları → reklam hesabın → Kampanyaları Yönet (veya Tam Kontrol).' },
      { en: '• Pages → your Page → Create Content or higher.', tr: '• Sayfalar → sayfan → İçerik Oluştur veya üstü.' },
      { en: '• Pixels → your Pixel → Full Control.', tr: '• Pikseller → pikselin → Tam Kontrol.' },
      { en: 'Save.', tr: 'Kaydet.' },
    ],
    links: [
      { label: { en: 'Business Settings → System Users', tr: 'Business Settings → Sistem Kullanıcıları' }, href: 'https://business.facebook.com/settings/system-users' },
    ],
    doneWhen: {
      en: 'All four assets (App, Ad Account, Page, Pixel) are assigned to the Sellora System User.',
      tr: 'Dört varlığın da (Uygulama, Reklam Hesabı, Sayfa, Piksel) Sellora Sistem Kullanıcısına atandığı görülür.',
    },
  },
  {
    id: 'system-token',
    title: {
      en: '6. Generate the System User access token',
      tr: '6. Sistem Kullanıcısı Erişim Token’ı Oluştur',
    },
    goal: {
      en: 'This token is what Sellora sends with every Meta API call.',
      tr: 'Bu token, Sellora’nın her Meta API çağrısında gönderdiği kimliktir.',
    },
    actions: [
      { en: 'On the Sellora System User, click Generate New Token.', tr: 'Sellora Sistem Kullanıcısı üzerinde Yeni Token Oluştur’a tıkla.' },
      { en: 'Select your Meta app.', tr: 'Meta uygulamanı seç.' },
      { en: 'Select permissions: ads_read, ads_management, business_management.', tr: 'İzinleri seç: ads_read, ads_management, business_management.' },
      { en: '(Optional) pages_read_engagement if you plan Page-based flows.', tr: '(İsteğe bağlı) Sayfa tabanlı akışlar planlıyorsan pages_read_engagement.' },
      { en: 'Set token expiration to Never if offered.', tr: 'Sunulursa token süresini Süresiz yap.' },
      { en: 'Click Generate Token. Copy it once. Meta will not show it again.', tr: 'Token Oluştur’a tıkla. Tek seferde kopyala. Meta bir daha göstermez.' },
    ],
    links: [
      { label: { en: 'Business Settings → System Users', tr: 'Business Settings → Sistem Kullanıcıları' }, href: 'https://business.facebook.com/settings/system-users' },
    ],
    doneWhen: {
      en: 'You have the token copied to your clipboard.',
      tr: 'Token panonda kopyalanmış durumdadır.',
    },
    tip: {
      en: 'Never paste this token into chat, screenshots, or public places. Only into Sellora Settings.',
      tr: 'Bu token’ı asla sohbete, ekran görüntüsüne veya herkese açık yere yapıştırma. Sadece Sellora Ayarları’na.',
    },
  },
  {
    id: 'sellora-settings',
    title: {
      en: '7. Enter the token in Sellora',
      tr: '7. Token’ı Sellora’ya Gir',
    },
    goal: {
      en: 'Give Sellora the numeric Ad Account ID and the System User token.',
      tr: 'Sellora’ya sayısal Reklam Hesabı Kimliği ve Sistem Kullanıcısı token’ını ver.',
    },
    actions: [
      { en: 'Open Sellora → Settings → Meta Ads (Facebook & Instagram).', tr: 'Sellora → Ayarlar → Meta Ads (Facebook ve Instagram)’ı aç.' },
      { en: 'Reklam Hesabı Kimliği: paste the numeric Ad Account ID (e.g. 1234567890).', tr: 'Reklam Hesabı Kimliği: sayısal Reklam Hesabı Kimliğini yapıştır (örn. 1234567890).' },
      { en: 'Sistem Kullanıcısı Token’ı: paste the token from the previous step.', tr: 'Sistem Kullanıcısı Token’ı: önceki adımdaki token’ı yapıştır.' },
      { en: 'Click Save & Test Connection.', tr: 'Kaydet ve Bağlantıyı Test Et’e tıkla.' },
    ],
    links: [
      { label: { en: 'Open Sellora Settings', tr: 'Sellora Ayarları’nı Aç' }, href: '/settings' },
    ],
    doneWhen: {
      en: 'The status shows "Connected" (0 campaigns is fine if the account is empty).',
      tr: 'Durum "Bağlandı" gösterir (hesap boşsa 0 kampanya normaldir).',
    },
    tip: {
      en: 'If you see "API access blocked", check Business Support Home / Account Quality for restrictions on your Business, App, Ad Account, or personal Facebook account.',
      tr: '"API access blocked" görüyorsan Business Support Home / Hesap Kalitesi’nde İşletme, Uygulama, Reklam Hesabı veya kişisel Facebook hesabındaki kısıtlamaları kontrol et.',
    },
  },
  {
    id: 'shopify-connect',
    title: {
      en: '8. Connect Shopify to Sellora',
      tr: '8. Shopify’ı Sellora’ya Bağla',
    },
    goal: {
      en: 'Sellora reads Shopify orders to compute real profit and ROAS, not just Meta’s numbers.',
      tr: 'Sellora, gerçek kâr ve ROAS’ı hesaplamak için Shopify siparişlerini okur; sadece Meta rakamlarına güvenmez.',
    },
    actions: [
      { en: 'Open Sellora → Settings → Shopify Stores.', tr: 'Sellora → Ayarlar → Shopify Mağazaları’nı aç.' },
      { en: 'Click Add Store, enter your store domain, and complete OAuth.', tr: 'Mağaza Ekle’ye tıkla, mağaza alan adını gir ve OAuth’u tamamla.' },
      { en: 'After it saves, click Sync to import products and orders.', tr: 'Kaydettikten sonra Senkronize Et’e tıklayarak ürün ve siparişleri içe aktar.' },
    ],
    links: [
      { label: { en: 'Sellora Shopify Stores', tr: 'Sellora Shopify Mağazaları' }, href: '/settings/shopify' },
      { label: { en: 'Sellora Products', tr: 'Sellora Ürünler' }, href: '/products' },
    ],
    doneWhen: {
      en: 'Products and orders appear in Sellora and last sync time is recent.',
      tr: 'Ürün ve siparişler Sellora’da görünür ve son senkronizasyon zamanı yakındır.',
    },
  },
];

interface SetupHelpModalProps {
  open: boolean;
  onClose: () => void;
}

export default function SetupHelpModal({ open, onClose }: SetupHelpModalProps) {
  const { locale: appLocale } = useTranslation();
  const [lang, setLang] = useState<Locale>(appLocale);
  const [activeId, setActiveId] = useState<string>(STEPS[0].id);
  const [doneMap, setDoneMap] = useState<Record<string, boolean>>({});

  useEffect(() => { setLang(appLocale); }, [appLocale]);

  useEffect(() => {
    if (!open) return;
    try {
      const raw = window.localStorage.getItem(PROGRESS_KEY);
      if (raw) setDoneMap(JSON.parse(raw));
    } catch {}
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeStep = useMemo(() => STEPS.find(s => s.id === activeId) ?? STEPS[0], [activeId]);
  const activeIndex = STEPS.findIndex(s => s.id === activeStep.id);
  const doneCount = STEPS.reduce((n, s) => n + (doneMap[s.id] ? 1 : 0), 0);
  const total = STEPS.length;
  const percent = Math.round((doneCount / total) * 100);

  const L = (b: Bilingual) => b[lang];

  const toggleDone = (id: string) => {
    setDoneMap(prev => {
      const next = { ...prev, [id]: !prev[id] };
      try { window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const goPrev = () => setActiveId(STEPS[Math.max(0, activeIndex - 1)].id);
  const goNext = () => setActiveId(STEPS[Math.min(STEPS.length - 1, activeIndex + 1)].id);

  const handleClose = () => {
    try { window.localStorage.setItem(STORAGE_KEY, '1'); } catch {}
    onClose();
  };

  if (!open) return null;

  const langBtn = (target: Locale, label: string) => (
    <button
      onClick={() => setLang(target)}
      aria-pressed={lang === target}
      style={{
        padding: '4px 10px', fontSize: 11, fontWeight: 600, borderRadius: 6,
        border: '1px solid var(--border)',
        background: lang === target ? 'var(--accent)' : 'transparent',
        color: lang === target ? '#fff' : 'var(--text-muted)',
        cursor: 'pointer',
      }}
    >{label}</button>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-help-title"
      onClick={handleClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(1080px, 100%)', maxHeight: '90vh', display: 'grid',
          gridTemplateColumns: '280px 1fr', background: 'var(--surface)',
          border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden',
        }}
      >
        <aside style={{ borderRight: '1px solid var(--border)', background: 'var(--surface-2, var(--surface))', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '16px 16px 8px' }}>
            <div id="setup-help-title" style={{ fontWeight: 700, fontSize: 15 }}>{L(UI.title)}</div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{L(UI.subtitle)}</div>
            <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
              {langBtn('tr', 'TR')}
              {langBtn('en', 'EN')}
            </div>
            <div style={{ marginTop: 10, height: 6, background: 'var(--border)', borderRadius: 999, overflow: 'hidden' }}>
              <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent)' }} />
            </div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>{doneCount} / {total} {L(UI.progress)}</div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px' }}>
            {STEPS.map((s, i) => {
              const done = !!doneMap[s.id];
              const active = s.id === activeId;
              return (
                <button
                  key={s.id}
                  onClick={() => setActiveId(s.id)}
                  style={{
                    width: '100%', textAlign: 'left', padding: '8px 10px', borderRadius: 8,
                    background: active ? 'var(--accent-light, rgba(59,130,246,0.12))' : 'transparent',
                    border: active ? '1px solid var(--accent)' : '1px solid transparent',
                    color: 'var(--text)', display: 'flex', gap: 8, alignItems: 'flex-start',
                    marginBottom: 2, cursor: 'pointer',
                  }}
                >
                  <span aria-hidden style={{
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    width: 18, height: 18, borderRadius: 999, fontSize: 11, flexShrink: 0,
                    background: done ? 'var(--success)' : 'var(--border)',
                    color: done ? '#fff' : 'var(--text-muted)', marginTop: 1,
                  }}>{done ? '✓' : i + 1}</span>
                  <span style={{ fontSize: 12, lineHeight: 1.35 }}>{L(s.title).replace(/^\d+\.\s*/, '')}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <section style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <header style={{ padding: '16px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{L(UI.step)} {activeIndex + 1} {L(UI.of)} {total}</div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{L(activeStep.title)}</div>
            </div>
            <button onClick={handleClose} aria-label={L(UI.close)} className="s-btn s-btn-secondary s-btn-sm">{L(UI.close)}</button>
          </header>

          <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>{L(activeStep.goal)}</div>

            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{L(UI.do)}</div>
            <ol style={{ paddingLeft: 20, margin: 0, marginBottom: 14 }}>
              {activeStep.actions.map((a, i) => (
                <li key={i} style={{ fontSize: 13, lineHeight: 1.55, marginBottom: 4 }}>{L(a)}</li>
              ))}
            </ol>

            {activeStep.links.length > 0 && (
              <>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{L(UI.linksHeader)}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                  {activeStep.links.map(l => (
                    <a
                      key={l.href}
                      href={l.href}
                      target={l.href.startsWith('http') ? '_blank' : undefined}
                      rel={l.href.startsWith('http') ? 'noopener noreferrer' : undefined}
                      className="s-btn s-btn-secondary s-btn-sm no-underline"
                      style={{ fontSize: 12 }}
                    >
                      {L(l.label)} ↗
                    </a>
                  ))}
                </div>
              </>
            )}

            <div style={{
              padding: 12, borderRadius: 8, background: 'var(--success-light, rgba(16,185,129,0.10))',
              border: '1px solid rgba(16,185,129,0.35)', marginBottom: 12,
            }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--success)', marginBottom: 2 }}>{L(UI.doneWhen)}</div>
              <div style={{ fontSize: 13 }}>{L(activeStep.doneWhen)}</div>
            </div>

            {activeStep.tip && (
              <div style={{
                padding: 12, borderRadius: 8, background: 'var(--warning-light, rgba(234,179,8,0.10))',
                border: '1px solid rgba(234,179,8,0.35)', marginBottom: 12,
              }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--warning)', marginBottom: 2 }}>{L(UI.watchOut)}</div>
                <div style={{ fontSize: 13 }}>{L(activeStep.tip)}</div>
              </div>
            )}

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={!!doneMap[activeStep.id]}
                onChange={() => toggleDone(activeStep.id)}
              />
              {L(UI.iFinished)}
            </label>
          </div>

          <footer style={{ padding: '12px 20px', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <button onClick={goPrev} disabled={activeIndex === 0} className="s-btn s-btn-secondary s-btn-sm">{L(UI.previous)}</button>
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{L(UI.savedLocally)}</div>
            <button onClick={activeIndex === STEPS.length - 1 ? handleClose : goNext} className="s-btn s-btn-primary s-btn-sm">
              {activeIndex === STEPS.length - 1 ? L(UI.finish) : L(UI.next)}
            </button>
          </footer>
        </section>
      </div>
    </div>
  );
}

export function useSetupHelpAutoOpen(): [boolean, () => void, () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      const seen = window.localStorage.getItem(STORAGE_KEY);
      if (!seen) setOpen(true);
    } catch {}
  }, []);
  return [open, () => setOpen(true), () => setOpen(false)];
}
