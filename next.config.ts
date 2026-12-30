import type { NextConfig } from "next";

const securityHeaders = [
  // Same-origin only: document and resource previews are embedded in this app.
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      // vercel.com is required for the Blob client-upload handshake used by private stores.
      "connect-src 'self' https://vercel.com https://blob.vercel-storage.com https://*.blob.vercel-storage.com https://*.public.blob.vercel-storage.com",
      "frame-src 'self' blob:",
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Tesseract, PDFium and sharp load runtime assets from node_modules at request time.
  serverExternalPackages: ["tesseract.js", "@hyzyla/pdfium", "sharp"],
  // Title scan accepts PDFs up to 25 MB and up to 50 MB total. Next buffers
  // request bodies for middleware by default at 10 MB.
  experimental: {
    middlewareClientMaxBodySize: "60mb",
  },
  // Initial official state PDF templates are read by the server at seed time.
  outputFileTracingIncludes: {
    "/api/forms/**": ["./form-templates/**/*"],
    "/forms/**": ["./form-templates/**/*"],
    "/api/title-scan/**": ["./node_modules/@hyzyla/pdfium/dist/pdfium.wasm"],
  },
  // Allow the cloud preview hostname while developing locally.
  allowedDevOrigins: ["*.agent37.app", "*.style.dev"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
