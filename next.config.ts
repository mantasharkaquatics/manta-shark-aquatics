import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev only: lets a second browser session run on http://127.0.0.1:3000
  // (a coach or admin beside a parent on localhost). Next 16 blocks dev
  // resources from any other origin, and the page never hydrates.
  allowedDevOrigins: ['127.0.0.1'],
  // /services was deleted in a55eccf ("/plans is the only place prices live
  // now"; the homepage button that led there goes to /plans) with no
  // forwarding, and old links still point at it -- the Chinese ones too.
  // /programs came a month later and has no prices. Temporary (307) so the
  // target can still change without browsers having remembered this one.
  // A family's own data is never kept by a browser or a cache between
  // (14-role test 2, J115: the safety answers had no Cache-Control).
  async headers() {
    // Security headers on every page and API answer (review 2026-12-09: the
    // site sent none). No page is meant to be shown inside another site's
    // frame, so framing is refused outright -- that stops a hostile page from
    // laying the admin or booking screens under invisible buttons. The CSP
    // carries frame-ancestors only: a script policy would have to list
    // Stripe, Supabase, Google and the inline head script, and one miss
    // breaks payments. Camera (desk QR scan), microphone (coach recorder)
    // and location (我到了) stay available to our own pages only.
    const security = [
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000' },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(self), browsing-topics=()' },
    ];
    // Private areas are asked not to be indexed even if a link to them
    // leaks: robots.txt only asks crawlers not to fetch, and the AI crawlers
    // are let in at launch.
    const noindex = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];
    return [
      { source: '/:path*', headers: security },
      { source: '/api/:path*', headers: noindex },
      { source: '/admin/:path*', headers: noindex },
      { source: '/coach/:path*', headers: noindex },
      { source: '/dashboard/:path*', headers: noindex },
      { source: '/api/parent/:path*', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
    ];
  },
  async redirects() {
    return [
      { source: '/services', destination: '/plans', permanent: false },
      { source: '/:locale(zh-Hant|zh-Hans)/services', destination: '/:locale/plans', permanent: false },
    ];
  },
};

export default nextConfig;
