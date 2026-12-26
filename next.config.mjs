// @ts-check
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/** @type {import('next').NextConfig} */
const config = {
  output: 'export',
  turbopack: { root: import.meta.dirname },
  compiler: {
    define: { 'globalThis.OPENPE_DESKTOP_PACKAGE': process.env.OPENPE_DESKTOP_PACKAGE === '1' },
  },
  images: { unoptimized: true },
  devIndicators: false,
  logging: {
    incomingRequests: process.env.OPENPE_DEV_VERBOSE !== '0',
    browserToTerminal: 'warn',
  },
};
/** @param {string} phase @returns {Promise<import('next').NextConfig>} */
export default async function nextConfig(phase) {
  if (phase !== PHASE_DEVELOPMENT_SERVER) return config;
  const { browserPreviewServer, maxAssemblyBytes } = await import('./server/browser-previews.mjs');
  const previews = await browserPreviewServer();
  return {
    ...config,
    output: undefined,
    // Let .FCStd uploads reach the preview service intact. The authenticated
    // reader enforces this limit on both the archive and its expanded members.
    experimental: { proxyClientMaxBodySize: maxAssemblyBytes },
    rewrites: async () => [
      {
        source: '/api/browser-preview/:path*',
        destination: `${previews.base}/api/browser-preview/:path*`,
      },
    ],
  };
}
