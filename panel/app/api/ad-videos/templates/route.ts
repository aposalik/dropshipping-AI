import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

// GET /api/ad-videos/templates?category=<optional>
// Public to logged-in users — anyone can browse the template gallery.
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const category = searchParams.get('category');

  const sql = category
    ? 'SELECT id, label, category, preview_video_url, thumbnail_url, description, default_image_model, default_video_model, estimated_cost_usd, duration_seconds, created_at FROM ugc_templates WHERE active = 1 AND category = ? ORDER BY created_at DESC'
    : 'SELECT id, label, category, preview_video_url, thumbnail_url, description, default_image_model, default_video_model, estimated_cost_usd, duration_seconds, created_at FROM ugc_templates WHERE active = 1 ORDER BY created_at DESC';

  const result = category
    ? await execute(sql, [category])
    : await execute(sql);

  return NextResponse.json({ templates: result.rows });
}

// POST /api/ad-videos/templates — admin only
// Body: { label, category, previewVideoUrl, thumbnailUrl?, description?, workflowJson, defaultImageModel?, defaultVideoModel?, estimatedCostUsd?, durationSeconds? }
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const {
    label,
    category,
    previewVideoUrl,
    thumbnailUrl,
    description,
    workflowJson,
    defaultImageModel,
    defaultVideoModel,
    estimatedCostUsd,
    durationSeconds,
  } = await req.json();

  if (!label || !category || !previewVideoUrl || !workflowJson) {
    return NextResponse.json(
      { error: 'label, category, previewVideoUrl, and workflowJson are required' },
      { status: 400 },
    );
  }

  const allowedCategories = ['ugc', 'product_shot', 'motion', 'ads', 'posters'];
  if (!allowedCategories.includes(category)) {
    return NextResponse.json(
      { error: `category must be one of: ${allowedCategories.join(', ')}` },
      { status: 400 },
    );
  }

  // Validate workflow_json parses
  try {
    if (typeof workflowJson === 'string') JSON.parse(workflowJson);
  } catch {
    return NextResponse.json({ error: 'workflowJson is not valid JSON' }, { status: 400 });
  }

  const wfString = typeof workflowJson === 'string' ? workflowJson : JSON.stringify(workflowJson);

  const result = await execute(
    `INSERT INTO ugc_templates
       (label, category, preview_video_url, thumbnail_url, description, workflow_json,
        default_image_model, default_video_model, estimated_cost_usd, duration_seconds)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      label,
      category,
      previewVideoUrl,
      thumbnailUrl ?? null,
      description ?? '',
      wfString,
      defaultImageModel ?? null,
      defaultVideoModel ?? null,
      estimatedCostUsd ?? null,
      durationSeconds ?? null,
    ],
  );

  return NextResponse.json({ id: result.lastInsertRowid, label, category });
}

// DELETE /api/ad-videos/templates?id=<id> — admin only, soft-delete
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  await execute('UPDATE ugc_templates SET active = 0 WHERE id = ?', [id]);
  return NextResponse.json({ ok: true });
}
