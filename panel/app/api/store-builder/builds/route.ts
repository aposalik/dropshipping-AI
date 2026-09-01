import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { PRESETS } from '@/lib/palette';

interface BuildRow {
  id: number;
  name: string;
  shop_id: number;
  product_shopify_id: string;
  product_handle: string | null;
  product_title: string | null;
  template_id: number;
  palette_id: string;
  palette_json: string;
  source_theme_shopify_id: string | null;
  status: string;
  draft_theme_id: string | null;
  preview_url: string | null;
  error: string | null;
  created_at: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const limit = parseInt(searchParams.get('limit') ?? '30');

  const rows = (await execute(
    'SELECT * FROM store_builder_builds ORDER BY created_at DESC LIMIT ?', [limit]
  )).rows as unknown as BuildRow[];

  return NextResponse.json(rows);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as {
    shopId: number;
    productShopifyId: string;
    productHandle?: string;
    productTitle?: string;
    templateId: number;
    paletteId: string;
    customPalette?: Record<string, string>;
    brandName?: string;
  };

  const { shopId, productShopifyId, templateId, paletteId } = body;
  if (!shopId || !productShopifyId || !templateId || !paletteId) {
    return NextResponse.json({ error: 'shopId, productShopifyId, templateId, paletteId required' }, { status: 400 });
  }

  // Resolve palette
  let palette = PRESETS.find(p => p.id === paletteId);
  if (!palette && paletteId === 'custom' && body.customPalette) {
    palette = {
      id: 'custom',
      name: 'Custom',
      roles: body.customPalette as never,
      isCustom: true,
    };
  }
  if (!palette) return NextResponse.json({ error: `Unknown palette: ${paletteId}` }, { status: 400 });

  // Verify template exists and is ready
  const template = (await execute('SELECT id, status FROM store_builder_templates WHERE id = ?', [templateId])).rows[0] as unknown as { id: number; status: string } | undefined;
  if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 });
  if (template.status !== 'ready') {
    return NextResponse.json({ error: `Template is not ready (status: ${template.status})` }, { status: 400 });
  }

  const buildName = `${body.productTitle ?? 'Build'} — ${palette.name} — #${Date.now().toString(36).toUpperCase()}`;

  const result = await execute(`
    INSERT INTO store_builder_builds
      (name, shop_id, product_shopify_id, product_handle, product_title,
       template_id, palette_id, palette_json, brand_name, source_theme_shopify_id, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
  `, [
    buildName,
    shopId,
    productShopifyId,
    body.productHandle ?? null,
    body.productTitle ?? null,
    templateId,
    paletteId,
    JSON.stringify(palette),
    body.brandName?.trim() || null,
    null,
  ]);

  const build = (await execute('SELECT * FROM store_builder_builds WHERE id = ?', [Number(result.lastInsertRowid)])).rows[0] as unknown as BuildRow;

  return NextResponse.json(build, { status: 201 });
}
