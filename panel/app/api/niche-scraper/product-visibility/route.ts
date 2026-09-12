import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { rememberProduct, type VisibilityProductInput } from '@/lib/product-visibility-store';
import type { ProductVisibilitySource } from '@/lib/product-visibility';

const SOURCES = new Set<ProductVisibilitySource>(['facebook', 'tiktok', 'trendtrack']);

function short(value: unknown, limit = 500): string | null {
  const result = typeof value === 'string' ? value.trim().slice(0, limit) : '';
  return result || null;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });

  const source = short(body.source, 20) as ProductVisibilitySource | null;
  const name = short(body.name, 200);
  if (!source || !SOURCES.has(source) || !name) {
    return NextResponse.json({ error: 'A valid source and product name are required.' }, { status: 400 });
  }

  const input: VisibilityProductInput = {
    source,
    name,
    productUrl: short(body.productUrl, 2_000),
    supplierKey: short(body.supplierKey, 200),
    imageDhash: short(body.imageDhash, 32),
    imageUrl: short(body.imageUrl, 2_000),
    category: short(body.category, 160),
    functionText: short(body.functionText, 500),
  };

  try {
    const identity = await rememberProduct(session.userId, 'hidden', input);
    return NextResponse.json({ ok: true, expiresInDays: 30, identity });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not hide product.' }, { status: 400 });
  }
}
