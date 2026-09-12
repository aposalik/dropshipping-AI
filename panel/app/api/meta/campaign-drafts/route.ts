import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { normalizeCampaignDraft } from '@/lib/campaign-builder';
import { loadCampaignDraftReadiness } from '@/lib/campaign-builder-server';
import {
  getCampaignDraft, listCampaignDrafts, loadCampaignDraftEvents, reviewCampaignDraft, saveCampaignDraft,
} from '@/lib/campaign-draft-store';

function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : 'Campaign draft request failed';
  const status = /not found/i.test(message) ? 404 : /stale|not ready|cannot be/i.test(message) ? 409 : 400;
  return NextResponse.json({ error: message }, { status });
}
function exactKeys(body: Record<string, unknown>, allowed: string[]): void {
  const unknown = Object.keys(body).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error(`Unknown request field(s): ${unknown.sort().join(', ')}`);
}
async function body(req: NextRequest): Promise<Record<string, unknown>> {
  const value = await req.json();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Request body must be an object');
  return value as Record<string, unknown>;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const id = req.nextUrl.searchParams.get('id');
    if (id) {
      const draft = await getCampaignDraft(id);
      if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
      const events = req.nextUrl.searchParams.get('events') === '1' ? await loadCampaignDraftEvents(id) : undefined;
      return NextResponse.json({ draft, ...(events ? { events } : {}) });
    }
    const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '50', 10) || 50;
    return NextResponse.json({ drafts: await listCampaignDrafts(limit) });
  } catch (error: unknown) { return errorResponse(error); }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const input = await body(req);
    exactKeys(input, ['id', 'expectedVersion', 'draft']);
    const normalized = normalizeCampaignDraft(input.draft);
    const readiness = await loadCampaignDraftReadiness(normalized);
    const saved = await saveCampaignDraft({
      id: input.id === undefined ? undefined : String(input.id),
      expectedVersion: input.expectedVersion === undefined ? undefined : Number(input.expectedVersion),
      normalized, readiness,
    });
    return NextResponse.json({ ok: true, ...saved, externalWrites: false });
  } catch (error: unknown) { return errorResponse(error); }
}

async function mutate(req: NextRequest) {
  const input = await body(req);
  const action = String(input.action ?? 'SAVE');
  if (action === 'SAVE') {
    exactKeys(input, ['action', 'id', 'expectedVersion', 'draft']);
    const normalized = normalizeCampaignDraft(input.draft);
    const readiness = await loadCampaignDraftReadiness(normalized);
    const saved = await saveCampaignDraft({ id: String(input.id), expectedVersion: Number(input.expectedVersion), normalized, readiness });
    return NextResponse.json({ ok: true, ...saved, externalWrites: false });
  }
  if (action === 'REVIEW') {
    exactKeys(input, ['action', 'id', 'expectedVersion']);
    const current = await getCampaignDraft(String(input.id));
    if (!current) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });
    const readiness = await loadCampaignDraftReadiness(current.normalized);
    const draft = await reviewCampaignDraft({ id: current.id, expectedVersion: Number(input.expectedVersion), readiness });
    return NextResponse.json({ ok: true, draft, externalWrites: false });
  }
  throw new Error('action must be SAVE or REVIEW');
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try { return await mutate(req); } catch (error: unknown) { return errorResponse(error); }
}
export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try { return await mutate(req); } catch (error: unknown) { return errorResponse(error); }
}
