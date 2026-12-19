import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "./"),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // we want strict type checking
    ignoreBuildErrors: false,
  },
  async rewrites() {
    const rawHost =
      process.env.NEXT_PUBLIC_API_HOST ||
      (process.env.NODE_ENV === "production"
        ? "https://franchisebridge-api-u54k.onrender.com"
        : "http://localhost:5000");
    const apiHost = rawHost.replace(/[\r\n]/g, "").trim().replace(/\/+$/, "");

    return [
      {
        source: "/api/:path*",
        destination: `${apiHost}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
