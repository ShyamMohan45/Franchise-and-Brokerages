import type { NextConfig } from "next";
import path from "path";

const PRODUCTION_API_HOSTS = new Set([
  "https://franchisebridge-api-u54k.onrender.com",
  "https://franchisebridge-api-u54n.onrender.com",
]);

function normalizeHost(raw?: string): string {
  return (raw || "").replace(/[\r\n]/g, "").trim().replace(/\/+$/, "");
}

function isStagingOrPreviewBuild(): boolean {
  return (
    process.env.VERCEL_ENV === "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF === "staging" ||
    process.env.NEXT_PUBLIC_APP_ENV === "staging" ||
    process.env.APP_ENV === "staging"
  );
}

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "./"),
  env: {
    NEXT_PUBLIC_STAGING_GUARD_ENV: process.env.VERCEL_ENV || "",
    NEXT_PUBLIC_STAGING_GUARD_REF: process.env.VERCEL_GIT_COMMIT_REF || "",
  },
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
    let apiHost = "";

    if (isStagingOrPreviewBuild()) {
      const candidate = normalizeHost(
        process.env.NEXT_PUBLIC_STAGING_API_HOST || process.env.NEXT_PUBLIC_API_HOST
      );
      if (!candidate || PRODUCTION_API_HOSTS.has(candidate)) {
        throw new Error(
          "[Staging Safeguard] Staging/Preview frontend cannot fall back or point to the production backend. Set NEXT_PUBLIC_STAGING_API_HOST or Preview NEXT_PUBLIC_API_HOST to your isolated staging backend URL."
        );
      }
      apiHost = candidate;
    } else {
      const rawHost =
        process.env.NEXT_PUBLIC_API_HOST ||
        (process.env.NODE_ENV === "production"
          ? "https://franchisebridge-api-u54k.onrender.com"
          : "http://localhost:5000");
      apiHost = normalizeHost(rawHost);
    }

    return [
      {
        source: "/api/:path*",
        destination: `${apiHost}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
