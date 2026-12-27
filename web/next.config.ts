import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // No Next.js badge in the corner: it would show on screen recordings.
  devIndicators: false,
};

export default nextConfig;
