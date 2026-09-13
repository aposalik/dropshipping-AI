import { execute } from '@/lib/db';

export interface LibraryVideo {
  id: string; name: string; description: string; tags: string;
  url: string; thumbnailUrl: string; duration: number; width: number; height: number;
}

export async function listLibraryVideos(userId: number): Promise<LibraryVideo[]> {
  const result = await execute('SELECT payload FROM smart_video_assets WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', [userId]);
  return result.rows.map(row => JSON.parse(String(row.payload)) as LibraryVideo);
}
