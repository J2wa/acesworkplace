import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['pdfkit'],
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
  outputFileTracingIncludes: {
    '/api/**/*': ['./drizzle/*.sql','./public/aces-logo.png','./node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff', './node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-italic.woff', './node_modules/@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff'],
  },
};

export default nextConfig;
