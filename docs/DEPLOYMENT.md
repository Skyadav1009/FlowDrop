# Deployment

## Local defaults

SQLite and one in-memory Channels process support local development and browser tests. No hosted account, payment method, or external STUN service is necessary for a localhost demo. Run `docker compose up --build` to start the optional development containers. Compose stores SQLite in a named volume.

## Vercel, Render and Neon

1. Create a Neon PostgreSQL database. Copy its TLS connection string to Render's `DATABASE_URL` secret. Neon documents a Free plan with 100 CU-hours and 1 GB of database storage per project, subject to account-level limits. The database holds metadata and can wake from scale-to-zero. [Neon plans](https://neon.com/docs/introduction/plans)
2. Create the Render web service from `render.yaml`. Keep a single Daphne process with the default in-memory channel layer. Supply the frontend HTTPS origin in `FRONTEND_ORIGINS`. Render Free can sleep after 15 minutes without inbound HTTP or WebSocket activity, takes about a minute to wake, and uses ephemeral disk. The template runs migrations on start and persists metadata to Neon. [Render Free](https://render.com/docs/free) · [Render WebSockets](https://render.com/docs/websocket)
3. Import the repo into Vercel with `frontend` as the root directory, using the Vite preset. If your actual Render hostname differs from `flowdrop-api.onrender.com`, change the API rewrite and CSP WebSocket host in `frontend/vercel.json`. Set `VITE_WS_ORIGIN` to the HTTPS Render origin. REST goes through the same-origin Vercel rewrite for refresh cookies, and the browser connects to Render directly for WSS. Vercel Hobby is for personal, noncommercial use and has usage caps. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite) · [External rewrites](https://vercel.com/docs/routing/rewrites) · [Hobby plan](https://vercel.com/docs/plans/hobby)
4. Check `/api/v1/health/`, registration and refresh cookies, room pairing, WebSocket upgrade, and a two-device transfer. Configure an operator-approved STUN service for wider NAT traversal. Run `python manage.py check --deploy` with production settings. Schedule `python manage.py cleanup_transfers --retain-days 30` and `python manage.py flushexpiredtokens` through your deployment's available job mechanism.

No accounts or public infrastructure are provisioned by this repository. Review provider limits before deployment. An established peer connection can carry bytes while signaling reconnects. A peer failure during a cold start will need signaling service availability before negotiation can resume.

## Environment

| Variable | Purpose |
|---|---|
| `DJANGO_SETTINGS_MODULE` | `config.settings.development` or `config.settings.production` |
| `DJANGO_SECRET_KEY` | Strong persistent secret in production. Local default is a process-only generated value |
| `DJANGO_ALLOWED_HOSTS` | Comma-separated Django host names. Production can fall back to Render's external hostname |
| `FRONTEND_ORIGINS` | Explicit comma-separated browser origins for CORS, WebSocket and cookie operations |
| `DATABASE_URL` | TLS PostgreSQL URL in production. Local default is SQLite |
| `REDIS_URL` | Shared Redis Channels layer and cache for multi-process deployment |
| `TRUSTED_PROXY_COUNT` | Number of trusted proxy hops for DRF client IP identification. Match the actual edge path |
| `DJANGO_HSTS_INCLUDE_SUBDOMAINS`, `DJANGO_HSTS_PRELOAD` | Enable only for domains you control and have configured for HTTPS throughout. Django reports advisory warnings when these are disabled |
| `INVITE_MINUTES`, `ROOM_HOURS` | Expiration for pairing invitations and existing room credentials |
| `STUN_URLS` | Empty for local use. The Render template uses Cloudflare's public STUN endpoint, `stun:stun.cloudflare.com:3478`. [Service addresses](https://developers.cloudflare.com/realtime/turn/) |
| `TURN_ENABLED` | Set to `1` to enable credential issuance, `0` to disable |
| `TURN_URLS`, `TURN_SHARED_SECRET` | Authorized coturn-compatible relay endpoints and server-side shared secret |
| `TURN_CREDENTIAL_SECONDS` | Expiration for issued TURN credentials |
| `VITE_WS_ORIGIN` | Published HTTPS/WSS signaling origin when distinct from the frontend |
| `VITE_CHUNK_SIZE` | Optional conservative power-of-two message payload from 256 to 16384 bytes |
| `FLOWDROP_DEV_BACKEND` | Vite development proxy target. Defaults to the local Django service |

## Optional relay

FlowDrop implements the coturn shared-secret credential format. Configure `use-auth-secret`, a private `static-auth-secret`, allocation quotas and bandwidth caps on your relay. Restrict network access and review relay egress rules. Django rate limits requests to the credential endpoint and requires an approved room capability. Set `TURN_ENABLED=0` to stop new credential issuance. Disable allocations at the relay itself to stop current relay traffic. [coturn configuration](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)

Cloudflare is an alternative relay provider with its own credential generation API. FlowDrop currently supports coturn-compatible credentials. A relay provider controls billing and hard spending caps. Review its published pricing, limits and spending controls before enabling metered relay traffic. [Cloudflare TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/)
