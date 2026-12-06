import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import type { NextConfig } from "next";
import { mediapipeVersion, prepareMediapipe } from "./scripts/prepare-mediapipe.mjs";

// MediaPipe's runtime is served from /mp/<version>/wasm and its models from /mp/models (see
// scripts/prepare-mediapipe.mjs). The files are prepared here, not in an npm prebuild step, because Vercel runs
// `next build` directly and an npm pre-script never runs there.
const root = process.cwd();

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_MEDIAPIPE_VERSION: mediapipeVersion(root) },
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
        ],
      },
      {
        // The camera-free demo must never be able to use the camera, whatever runs on the page.
        source: "/demo",
        headers: [{ key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" }],
      },
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
      {
        // Versioned paths (runtime by package version, models by model version), so they can be kept for good.
        source: "/mp/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/icon.svg" }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default async function config(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER) await prepareMediapipe(root);
  return nextConfig;
}
