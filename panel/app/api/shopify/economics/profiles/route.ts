import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { calculateProjectedEconomics, type ProductEconomicsProfile } from '@/lib/economics';
import { loadProfiles } from '@/lib/economics-store';

const MONEY_FIELDS = [
  'selling_price', 'supplier_cost', 'inbound_freight', 'prep_receiving',
  'pick_pack', 'outbound_shipping', 'payment_fee_fixed', 'other_variable_cost',
] as const;
const PERCENT_FIELDS = [
  'payment_fee_percent', 'refund_reserve_percent', 'average_discount_percent',
  'target_profit_margin_percent',
] as const;

function parseNumber(value: unknown, field: string, max?: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || (max !== undefined && parsed > max)) {
    throw new Error(`${field} must be between 0 and ${max ?? 'a valid positive amount'}`);
  }
  return Number(parsed.toFixed(4));
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const profiles = await loadProfiles();
  return NextResponse.json({
    profiles: profiles.map(profile => ({ ...profile, projected: calculateProjectedEconomics(profile) })),
  });
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const body = await req.json() as Partial<ProductEconomicsProfile>;
    const storeId = Number(body.store_id);
    const productId = String(body.product_id ?? '').trim();
    const variantId = String(body.variant_id ?? '').trim();
    const productTitle = String(body.product_title ?? '').trim();
    const currency = String(body.currency ?? 'USD').trim().toUpperCase();
    if (!Number.isInteger(storeId) || storeId <= 0 || !productId || !productTitle) {
      return NextResponse.json({ error: 'store_id, product_id, and product_title are required' }, { status: 400 });
    }
    const store = await execute('SELECT id FROM shopify_stores WHERE id = ? AND active = 1', [storeId]);
    if (store.rows.length === 0) return NextResponse.json({ error: 'Shopify store not found' }, { status: 404 });

    const values: Record<string, number> = {};
    for (const field of MONEY_FIELDS) values[field] = parseNumber(body[field], field);
    for (const field of PERCENT_FIELDS) values[field] = parseNumber(body[field], field, 100);

    await execute(`INSERT INTO shopify_product_economics (
      store_id, product_id, variant_id, product_title, currency,
      selling_price, supplier_cost, inbound_freight, prep_receiving, pick_pack,
      outbound_shipping, payment_fee_percent, payment_fee_fixed,
      refund_reserve_percent, average_discount_percent, other_variable_cost,
      target_profit_margin_percent, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(store_id, product_id, variant_id) DO UPDATE SET
      product_title=excluded.product_title, currency=excluded.currency,
      selling_price=excluded.selling_price, supplier_cost=excluded.supplier_cost,
      inbound_freight=excluded.inbound_freight, prep_receiving=excluded.prep_receiving,
      pick_pack=excluded.pick_pack, outbound_shipping=excluded.outbound_shipping,
      payment_fee_percent=excluded.payment_fee_percent, payment_fee_fixed=excluded.payment_fee_fixed,
      refund_reserve_percent=excluded.refund_reserve_percent,
      average_discount_percent=excluded.average_discount_percent,
      other_variable_cost=excluded.other_variable_cost,
      target_profit_margin_percent=excluded.target_profit_margin_percent,
      updated_at=datetime('now')`, [
      storeId, productId, variantId, productTitle, currency,
      values.selling_price, values.supplier_cost, values.inbound_freight, values.prep_receiving,
      values.pick_pack, values.outbound_shipping, values.payment_fee_percent,
      values.payment_fee_fixed, values.refund_reserve_percent, values.average_discount_percent,
      values.other_variable_cost, values.target_profit_margin_percent,
    ]);

    const profile: ProductEconomicsProfile = {
      store_id: storeId, product_id: productId, variant_id: variantId, product_title: productTitle, currency,
      selling_price: values.selling_price, supplier_cost: values.supplier_cost,
      inbound_freight: values.inbound_freight, prep_receiving: values.prep_receiving,
      pick_pack: values.pick_pack, outbound_shipping: values.outbound_shipping,
      payment_fee_percent: values.payment_fee_percent, payment_fee_fixed: values.payment_fee_fixed,
      refund_reserve_percent: values.refund_reserve_percent,
      average_discount_percent: values.average_discount_percent,
      other_variable_cost: values.other_variable_cost,
      target_profit_margin_percent: values.target_profit_margin_percent,
    };
    return NextResponse.json({ profile, projected: calculateProjectedEconomics(profile) });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid economics profile' }, { status: 400 });
  }
}
