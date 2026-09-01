import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface ShopifyStore {
  shop_domain: string;
  access_token: string;
}

interface GeneratedDesign {
  storeName: string;
  tagline: string;
  colors: { primary: string; secondary: string; accent: string };
  heroHeadline: string;
  heroSub: string;
  cta: string;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { design, storeId }: { design: GeneratedDesign; storeId: string | number } = await req.json();

  const store = (await execute('SELECT shop_domain, access_token FROM shopify_stores WHERE id = ?', [storeId])).rows[0] as unknown as ShopifyStore | undefined;
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  const headers = {
    'X-Shopify-Access-Token': store.access_token,
    'Content-Type': 'application/json',
  };
  const base = `https://${store.shop_domain}/admin/api/2024-01`;

  try {
    // Get active theme
    const themesRes = await fetch(`${base}/themes.json`, { headers });
    const themesData = await themesRes.json() as { themes: { id: number; role: string }[] };
    const activeTheme = themesData.themes.find(t => t.role === 'main');
    if (!activeTheme) return NextResponse.json({ error: 'No active theme found' }, { status: 400 });

    // Update theme settings via Asset API (settings_data.json)
    const assetRes = await fetch(`${base}/themes/${activeTheme.id}/assets.json?asset[key]=config/settings_data.json`, { headers });
    const assetData = await assetRes.json() as { asset: { value: string } };

    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(assetData.asset?.value || '{}');
    } catch {
      settings = {};
    }

    // Inject our brand settings
    if (!settings.current) settings.current = {};
    const current = settings.current as Record<string, unknown>;
    current['colors_solid_button_labels'] = design.colors.accent;
    current['colors_accent_1'] = design.colors.primary;
    current['colors_accent_2'] = design.colors.secondary;

    await fetch(`${base}/themes/${activeTheme.id}/assets.json`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        asset: {
          key: 'config/settings_data.json',
          value: JSON.stringify(settings),
        },
      }),
    });

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
