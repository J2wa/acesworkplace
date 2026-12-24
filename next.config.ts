import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['pdfkit'],
  outputFileTracingIncludes: {
    '/api/**/*': ['./drizzle/*.sql','./node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff', './node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-italic.woff', './node_modules/@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff'],
  },
};

export default nextConfig;
