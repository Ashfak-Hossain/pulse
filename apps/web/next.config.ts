import type { NextConfig } from 'next';

// Where the NestJS API listens. Read when the app builds or starts in dev, not per request
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:4000';

const nextConfig: NextConfig = {
  // Both become the default in the next major version. Next prebuilds what it can of a page;
  // fetched data stays fresh unless marked `use cache`
  cacheComponents: true,
  partialPrefetching: true,
  // One origin for the browser, so the session cookies just work. In production Caddy does this
  rewrites: () => Promise.resolve([{ source: '/api/:path*', destination: `${apiUrl}/:path*` }]),
  // No other site may show our pages in a frame and trick people into clicking them. The API sends
  // its own headers
  headers: () =>
    Promise.resolve([
      {
        source: '/((?!api/).*)',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ]),
  // Ships TypeScript source, so Next compiles it with the app
  transpilePackages: ['@pulse/ui'],
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
  poweredByHeader: false,
  // At the bottom left, where it starts, Next's dev badge covers the account button
  devIndicators: { position: 'top-left' },
  // Our own instructions are in .claude/, and Dependabot reports upgrades
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
