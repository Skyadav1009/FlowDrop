const backendOrigin = process.env.VITE_WS_ORIGIN
if (!backendOrigin) {
  throw new Error('Set VITE_WS_ORIGIN to the HTTPS URL of the Render web service.')
}

const backend = new URL(backendOrigin)
if (
  !['https:', 'wss:'].includes(backend.protocol) || backend.username || backend.password ||
  backend.pathname !== '/' || backend.search || backend.hash
) {
  throw new Error('VITE_WS_ORIGIN must be an HTTPS or WSS origin without credentials, a path, a query, or a fragment.')
}

const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self' wss://${backend.host}`,
  "worker-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

export const config = {
  framework: 'vite',
  rewrites: [
    { source: '/api/v1/(.*)', destination: `https://${backend.host}/api/v1/$1` },
    { source: '/((?!api/).*)', destination: '/index.html' },
  ],
  headers: [{
    source: '/(.*)',
    headers: [
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Content-Security-Policy', value: contentSecurityPolicy },
    ],
  }],
}
