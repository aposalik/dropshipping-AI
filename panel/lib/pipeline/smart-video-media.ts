import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import ffprobe from 'ffprobe-static';
import { resolve, basename, dirname } from 'node:path';

const run = promisify(execFile);

export async function measureMedia(path: string) {
  const { stdout } = await run(ffprobe.path, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', path], { timeout: 15000 });
  const data = JSON.parse(stdout);
  const duration = Number(data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid media duration');
  return { duration, streams: data.streams as Array<{ codec_type: string }> };
}

export async function renderSmartClip(options: {
  media: string; audio: string; output: string; duration: number;
  width: number; height: number; isImage: boolean; isAvatar: boolean; subtitles?: string;
}) {
  const { media, audio, output, width, height, isImage, isAvatar } = options;
  const duration = Math.ceil(options.duration * 30) / 30;
  // All scenes use their original narration. Loop stock or freeze an avatar's final
  // frame as needed; pad audio to the same frame boundary for safe concatenation.
  const fonts = resolve(process.cwd(), 'public/fonts');
  const filterPath = (path: string) => path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''");
  const subtitleFilter = options.subtitles ? `,subtitles=filename='${filterPath(basename(options.subtitles))}':fontsdir='${filterPath(fonts)}'` : '';
  await run(ffmpeg || 'ffmpeg', ['-y', ...(isImage ? ['-loop', '1'] : isAvatar ? [] : ['-stream_loop', '-1']), '-i', media,
    '-i', audio, '-t', String(duration),
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30,tpad=stop_mode=clone:stop_duration=${duration}${subtitleFilter}`,
    '-af', 'aresample=44100,aformat=channel_layouts=stereo,apad',
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k', output], { timeout: 120000, maxBuffer: 10 * 1024 * 1024, cwd: dirname(output) });
  const metadata = await measureMedia(output);
  if (!metadata.streams.some(s => s.codec_type === 'video') || !metadata.streams.some(s => s.codec_type === 'audio')) throw new Error('Ses veya görüntü eksik');
  return duration;
}

export async function concatSmartClips(list: string, output: string, expectedDuration: number) {
  await run(ffmpeg || 'ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', output], { timeout: 120000 });
  const final = await measureMedia(output);
  if (!final.streams.some(s => s.codec_type === 'video') || !final.streams.some(s => s.codec_type === 'audio') || Math.abs(final.duration - expectedDuration) > 1) throw new Error('Final video doğrulaması başarısız');
  return final;
}
