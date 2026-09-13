import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { createAvatarProvider } from '@/lib/providers/avatar-provider';

async function ensureHeygenTable() {
  await execute(`CREATE TABLE IF NOT EXISTS heygen_avatars (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    cloudinary_id   TEXT NOT NULL,
    image_url       TEXT NOT NULL,
    name            TEXT NOT NULL DEFAULT '',
    heygen_group_id TEXT,
    heygen_avatar_id TEXT,
    heygen_look_id  TEXT,
    status          TEXT NOT NULL DEFAULT 'pending',
    error           TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
  )`, []);
}

// GET /api/preplarge/avatars — list saved avatars with HeyGen registration status
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ items: [], error: 'Cloudinary ayarlari eksik (Settings > Cloudinary)' });
  }

  try {
    const authHeader = 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
    const allResources: any[] = [];

    const url = `https://api.cloudinary.com/v1_1/${cloudName}/resources/image?prefix=preplarge/avatars/&type=upload&max_results=50`;
    const res = await fetch(url, {
      headers: { 'Authorization': authHeader },
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return NextResponse.json({ items: [], error: `Cloudinary listesi alinamadi (${res.status}): ${errBody.slice(0, 200)}` });
    }
    const data = await res.json();
    allResources.push(...(data.resources || []));

    allResources.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    // Get HeyGen registration data for all avatars
    await ensureHeygenTable();
    const heygenRows = await execute('SELECT * FROM heygen_avatars', []);
    const heygenMap = new Map<string, any>();
    for (const row of heygenRows.rows) {
      heygenMap.set(row['cloudinary_id'] as string, row);
    }

    const items = allResources.map((r: any) => {
      const heygen = heygenMap.get(r.public_id);
      return {
        url: r.secure_url,
        publicId: r.public_id,
        name: r.filename || r.public_id.split('/').pop(),
        format: r.format,
        heygen: heygen ? {
          status: heygen['status'] as string,
          groupId: heygen['heygen_group_id'] as string | null,
          avatarId: heygen['heygen_avatar_id'] as string | null,
          lookId: heygen['heygen_look_id'] as string | null,
          error: heygen['error'] as string | null,
        } : null,
      };
    });

    return NextResponse.json({ items });
  } catch (e: any) {
    return NextResponse.json({ items: [], error: e.message });
  }
}

// POST /api/preplarge/avatars — sign upload OR register with HeyGen
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const body = await req.json();

    if (body.action === 'register') {
      return handleRegister(body);
    }
    if (body.action === 'poll') {
      return handlePoll(body);
    }
    if (body.action === 'save_avatar_id') {
      return handleSaveAvatarId(body);
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }

  // Default: return signed upload params for Cloudinary
  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json(
      { error: 'Cloudinary credentials not configured.' },
      { status: 400 }
    );
  }

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/avatars';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  return NextResponse.json({ timestamp, signature, apiKey, cloudName, folder });
}

// Register a photo with HeyGen as a photo avatar
async function handleRegister(body: any) {
  const { publicId, imageUrl, name } = body;
  if (!publicId || !imageUrl) {
    return NextResponse.json({ error: 'publicId and imageUrl required' }, { status: 400 });
  }

  const settings = await getSettings();
  const provider = createAvatarProvider(settings);
  if (!provider) {
    return NextResponse.json({ error: 'HeyGen API key not configured in Settings' }, { status: 400 });
  }

  await ensureHeygenTable();
  const existing = await execute(
    'SELECT * FROM heygen_avatars WHERE cloudinary_id = ?',
    [publicId]
  );
  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    if (row['status'] === 'completed') {
      return NextResponse.json({
        status: 'completed',
        avatarId: row['heygen_avatar_id'],
        lookId: row['heygen_look_id'],
      });
    }
    if (row['status'] === 'processing' || row['status'] === 'pending') {
      return NextResponse.json({
        status: row['status'],
        groupId: row['heygen_group_id'],
      });
    }
    // Failed — allow re-registration by deleting old row
    await execute('DELETE FROM heygen_avatars WHERE cloudinary_id = ?', [publicId]);
  }

  try {
    const result = await provider.registerPhotoAvatar(imageUrl);

    await execute(
      `INSERT INTO heygen_avatars (cloudinary_id, image_url, name, heygen_group_id, status)
       VALUES (?, ?, ?, ?, ?)`,
      [publicId, imageUrl, name || '', result.groupId, 'processing']
    );

    return NextResponse.json({
      status: 'processing',
      groupId: result.groupId,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Poll HeyGen registration status
async function handlePoll(body: any) {
  const { publicId } = body;
  if (!publicId) {
    return NextResponse.json({ error: 'publicId required' }, { status: 400 });
  }

  await ensureHeygenTable();
  const row = await execute(
    'SELECT * FROM heygen_avatars WHERE cloudinary_id = ?',
    [publicId]
  );
  if (!row.rows.length) {
    return NextResponse.json({ error: 'Not registered' }, { status: 404 });
  }

  const record = row.rows[0];
  if (record['status'] === 'completed') {
    return NextResponse.json({
      status: 'completed',
      avatarId: record['heygen_avatar_id'],
      lookId: record['heygen_look_id'],
    });
  }

  const groupId = record['heygen_group_id'] as string;
  if (!groupId) {
    return NextResponse.json({ status: 'failed', error: 'No group ID' });
  }

  const settings = await getSettings();
  const provider = createAvatarProvider(settings);
  if (!provider) {
    return NextResponse.json({ error: 'HeyGen API key not configured' }, { status: 400 });
  }

  try {
    const result = await provider.pollPhotoAvatar(groupId);

    if (result.status === 'completed') {
      await execute(
        `UPDATE heygen_avatars SET status = 'completed',
         heygen_avatar_id = ?, heygen_look_id = ?,
         updated_at = datetime('now')
         WHERE cloudinary_id = ?`,
        [result.avatarId || '', result.lookId || '', publicId]
      );
      return NextResponse.json({
        status: 'completed',
        avatarId: result.avatarId,
        lookId: result.lookId,
      });
    }

    if (result.status === 'failed') {
      await execute(
        `UPDATE heygen_avatars SET status = 'failed', error = ?,
         updated_at = datetime('now')
         WHERE cloudinary_id = ?`,
        [result.error || 'Unknown error', publicId]
      );
      return NextResponse.json({
        status: 'failed',
        error: result.error,
      });
    }

    return NextResponse.json({ status: 'processing', groupId });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// Save a manually-obtained HeyGen avatar ID (user creates avatar on heygen.com, pastes ID here)
async function handleSaveAvatarId(body: any) {
  const { publicId, imageUrl, avatarId, name } = body;
  if (!publicId || !imageUrl || !avatarId) {
    return NextResponse.json({ error: 'publicId, imageUrl, and avatarId required' }, { status: 400 });
  }

  await ensureHeygenTable();
  const existing = await execute('SELECT id FROM heygen_avatars WHERE cloudinary_id = ?', [publicId]);
  if (existing.rows.length > 0) {
    await execute(
      `UPDATE heygen_avatars SET heygen_avatar_id = ?, status = 'completed', error = NULL, updated_at = datetime('now') WHERE cloudinary_id = ?`,
      [avatarId.trim(), publicId]
    );
  } else {
    await execute(
      `INSERT INTO heygen_avatars (cloudinary_id, image_url, name, heygen_avatar_id, status) VALUES (?, ?, ?, ?, 'completed')`,
      [publicId, imageUrl, name || '', avatarId.trim()]
    );
  }

  return NextResponse.json({ status: 'completed', avatarId: avatarId.trim() });
}

// DELETE /api/preplarge/avatars?publicId=xxx
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const publicId = req.nextUrl.searchParams.get('publicId');
  if (!publicId) return NextResponse.json({ error: 'publicId required' }, { status: 400 });

  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ error: 'Cloudinary not configured' }, { status: 400 });
  }

  try {
    const timestamp = Math.round(Date.now() / 1000);
    const toSign = `public_id=${publicId}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(toSign + apiSecret).digest('hex');

    const fd = new FormData();
    fd.append('public_id', publicId);
    fd.append('timestamp', String(timestamp));
    fd.append('signature', signature);
    fd.append('api_key', apiKey);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
      method: 'POST',
      body: fd,
    });
    const data = await res.json();
    if (data.result !== 'ok') throw new Error('Delete failed');

    await ensureHeygenTable();
    await execute('DELETE FROM heygen_avatars WHERE cloudinary_id = ?', [publicId]);

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
