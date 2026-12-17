import type { NextConfig } from 'next';
import path from 'path';

const config: NextConfig = {
  transpilePackages: ['@aisdkpro/ui'],
  devIndicators: false,
  poweredByHeader: false,
  outputFileTracingIncludes: {
    '/*': [
      './node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf',
      './node_modules/next/dist/compiled/@vercel/og/resvg.wasm',
      './node_modules/next/dist/compiled/@vercel/og/yoga.wasm',
    ],
  },
  experimental: {
    optimizePackageImports: ['lucide-react', '@aisdkpro/ui'],
  },
  webpack: (config) => {
    config.resolve.alias['@'] = path.resolve(__dirname);
    return config;
  },
};

export default config;
