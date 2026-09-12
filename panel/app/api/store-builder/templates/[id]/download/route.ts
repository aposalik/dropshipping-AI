import { NextRequest, NextResponse } from 'next/server';
import { readTemplateZipBytes } from '@/lib/store-builder/theme-storage';

export const runtime = 'nodejs';

// No auth — Shopify's servers must be able to fetch this URL during theme import
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const { filename, bytes } = await readTemplateZipBytes(Number(id));
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Theme ZIP not available' },
      { status: 404 },
    );
  }
}
