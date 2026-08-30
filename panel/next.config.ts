import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['better-sqlite3'],
  turbopack: {},
  allowedDevOrigins: [
    '100.117.235.76',
    'desktop-ibssoon.tail306835.ts.net',
  ],
};

export default nextConfig;
