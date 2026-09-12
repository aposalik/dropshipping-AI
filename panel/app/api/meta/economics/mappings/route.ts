import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import { loadMappings } from '@/lib/economics-store';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const accountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  return NextResponse.json({ mappings: await loadMappings(accountId) });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const accountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });

  try {
    const body = await req.json() as Record<string, unknown>;
    const campaignId = String(body.campaign_id ?? '').trim();
    const campaignName = String(body.campaign_name ?? '').trim();
    const storeId = Number(body.store_id);
    const productId = String(body.product_id ?? '').trim();
    const variantId = String(body.variant_id ?? '').trim();
    const productTitle = String(body.product_title ?? '').trim();
    if (!campaignId || !campaignName || !Number.isInteger(storeId) || storeId <= 0 || !productId || !productTitle) {
      return NextResponse.json({ error: 'Campaign, store, and product fields are required' }, { status: 400 });
    }
    const store = await execute('SELECT id FROM shopify_stores WHERE id = ? AND active = 1', [storeId]);
    if (store.rows.length === 0) return NextResponse.json({ error: 'Shopify store not found' }, { status: 404 });

    await execute(`INSERT INTO meta_campaign_product_mappings (
      account_id, campaign_id, campaign_name, store_id, product_id, variant_id,
      product_title, match_method, confirmed, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 1, datetime('now'), datetime('now'))
    ON CONFLICT(account_id, campaign_id) DO UPDATE SET
      campaign_name=excluded.campaign_name, store_id=excluded.store_id,
      product_id=excluded.product_id, variant_id=excluded.variant_id,
      product_title=excluded.product_title, match_method='manual', confirmed=1,
      updated_at=datetime('now')`,
    [accountId, campaignId, campaignName, storeId, productId, variantId, productTitle]);

    return NextResponse.json({ ok: true, mapping: {
      account_id: accountId, campaign_id: campaignId, campaign_name: campaignName,
      store_id: storeId, product_id: productId, variant_id: variantId,
      product_title: productTitle, match_method: 'manual', confirmed: true,
    } });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Mapping failed' }, { status: 400 });
  }
}
