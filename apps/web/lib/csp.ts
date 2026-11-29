/**
 * Content-Security-Policy of the pages, with a per-request nonce: only the scripts Next.js emits
 * (which carry the nonce) and those they load ('strict-dynamic') run. No third-party origin is
 * ever needed: images, the scan engine (WebAssembly) and the API are all served by the app.
 */
export function contentSecurityPolicy(nonce: string, dev = false): string {
  return [
    `default-src 'self'`,
    // 'wasm-unsafe-eval': the fallback scan engine (zxing-wasm). 'unsafe-eval' only for `next dev`.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ''}`,
    // React and Next.js set inline styles (style attributes); no script can come through them.
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `font-src 'self' data:`,
    `connect-src 'self'`,
    `media-src 'self' blob:`,
    `worker-src 'self' blob:`,
    `manifest-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    // No upgrade-insecure-requests: production is https only (HSTS), and the end-to-end tests
    // run the production build over plain http.
  ].join('; ');
}
