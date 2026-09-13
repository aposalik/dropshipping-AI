import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['@libsql/client', 'sharp', '@napi-rs/canvas', 'ffmpeg-static', 'ffprobe-static', 'remotion', '@remotion/bundler', '@remotion/renderer', '@remotion/cli'],
  // Force-bundle the ffmpeg/ffprobe binaries for the video routes. Next.js's
  // tracer sometimes only picks up the host-platform binary; explicitly listing
  // all binaries makes sure the Linux binary is bundled on Vercel regardless of
  // where the build ran.
  outputFileTracingIncludes: {
    '/api/preplarge/generate-smart-video': [
      './public/fonts/*.ttf',
      './node_modules/ffmpeg-static/ffmpeg',
      './node_modules/ffprobe-static/bin/**',
    ],
    '/api/ad-videos/merge-video': [
      './node_modules/ffmpeg-static/ffmpeg',
      './node_modules/ffprobe-static/bin/**',
    ],
    '/api/preplarge/merge-video': [
      './node_modules/ffmpeg-static/ffmpeg',
    ],
    '/api/preplarge/add-voiceover': [
      './node_modules/ffmpeg-static/ffmpeg',
      './node_modules/ffprobe-static/bin/**',
    ],
  },
  turbopack: {},
  allowedDevOrigins: [
    '100.117.235.76',
    'desktop-ibssoon.tail306835.ts.net',
  ],
};

export default nextConfig;
