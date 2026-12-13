# Deployment

## Local defaults

SQLite and one in-memory Channels process support local development and browser tests. No hosted account, payment method, or external STUN service is necessary for a localhost demo. Run `docker compose up --build` to start the optional development containers. Compose stores SQLite in a named volume.

## Vercel, Render and Neon

1. Choose the production Vercel hostname or custom domain. You'll use its full HTTPS origin in Render, for example `https://your-flowdrop.vercel.app`.
2. Create a Neon PostgreSQL database and copy its TLS connection string from **Connect**. The database stores user and transfer metadata. [Neon connection guide](https://neon.com/docs/connect/connect-from-any-app)
3. In Render, choose **New → Blueprint**, connect the GitHub repo on `main`, and keep `render.yaml` as the Blueprint path. Fill in the three prompted settings below and deploy. Copy the web service's actual HTTPS URL from the Render dashboard and open `/api/v1/health/` on it. Expect `{"status":"ok"}`. [Render Blueprints](https://render.com/docs/infrastructure-as-code)
4. In Vercel, import the same GitHub repo and use `main` as the production branch. Set **Root Directory** to `frontend`, **Framework Preset** to **Vite**, **Build Command** to `npm run build`, and **Output Directory** to `dist`. Add `https://flowdrop-api.onrender.com` as the **Production** value of `VITE_WS_ORIGIN`, then deploy. The static `frontend/vercel.json` proxies API requests to that Render service and allows browser WebSocket connections to it. If you deploy to a different Render host, update the API rewrite, the `connect-src` host in `frontend/vercel.json`, and `VITE_WS_ORIGIN` together. [Deploying Git repositories with Vercel](https://vercel.com/docs/git) · [Vercel environment variables](https://vercel.com/docs/environment-variables)
5. Check the final frontend domain in Vercel. If it differs from the one you entered in Render, update `FRONTEND_ORIGINS` in Render to match and redeploy the web service. Use the exact origin with the `https://` scheme and omit any path or trailing slash. If you serve the app on multiple production domains, list their exact origins separated by commas.

| Render setting | Value |
| --- | --- |
| `DATABASE_URL` | Neon TLS PostgreSQL connection string |
| `DJANGO_SECRET_KEY` | A persistent secret generated locally with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `FRONTEND_ORIGINS` | Production Vercel origin or custom frontend origin |

Paste the database URL and Django secret into Render's dashboard. `VITE_WS_ORIGIN` is a public URL that Vite embeds in the browser build. Vercel applies changes to that variable on the next deployment. If you already created the Render service, set the three values in its **Environment** tab. Render's built-in secret generator produces a 44-character value, and FlowDrop's production settings require at least 50 characters. [Render Blueprint secret settings](https://render.com/docs/blueprint-spec#prompting-for-secret-values)

### Verify the live deployment

1. Open `/api/v1/health/` on the Vercel domain and confirm it returns the same JSON as the Render URL. Open `/receive` directly to verify that frontend routes also work after a reload.
2. Register or sign in, then reload. Your account should stay signed in. This exercises the secure refresh cookie through Vercel's same-origin API rewrite.
3. Pair two devices on different networks, approve the receiver, and complete a file transfer. Check the browser's Network panel for a WebSocket upgrade to the Render service. This exercises both public signaling and peer connectivity. [Render WebSockets](https://render.com/docs/websocket)
4. Run `python manage.py check --deploy` with production settings. Schedule `python manage.py cleanup_transfers --retain-days 30` and `python manage.py flushexpiredtokens` using your deployment's job mechanism.

The Blueprint defaults to Render Free and one Daphne instance. Render Free can sleep after 15 minutes without inbound activity and can take about a minute to wake. For an always-on backend, select a paid web service plan. On a paid plan you can move `python manage.py migrate --noinput` to the pre-deploy command and start Daphne separately. Configure a shared `REDIS_URL` before adding Daphne instances so signaling messages reach both peers. Vercel Hobby is intended for personal, noncommercial projects. [Render Free](https://render.com/docs/free) · [Render deploy commands](https://render.com/docs/deploys#pre-deploy-command) · [Vercel Hobby](https://vercel.com/docs/plans/hobby)

The Blueprint enables STUN for discovery and leaves TURN disabled. Some pairs of networks require a TURN relay. Configure one using the optional relay settings below if you need transfers to work across those networks. An established peer connection can carry bytes while signaling reconnects. A peer failure during a cold start will need signaling service availability before negotiation can resume.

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
| `XIRSYS_IDENT`, `XIRSYS_SECRET` | Xirsys account ident and API secret, configured on the backend |
| `XIRSYS_CHANNEL` | Xirsys channel name, defaults to `flowdrop` |
| `VITE_WS_ORIGIN` | Render HTTPS origin for browser WebSocket connections. Match the host in `frontend/vercel.json` |
| `VITE_CHUNK_SIZE` | Optional conservative power-of-two message payload from 256 to 16384 bytes |
| `FLOWDROP_DEV_BACKEND` | Vite development proxy target. Defaults to the local Django service |

## Cross-network transfers with Xirsys TURN

1. Create a **Developer (free)** account in Xirsys and a channel named `flowdrop`. The Developer plan includes a 500 MB monthly TURN hard cap. When the cap is reached, relaying pauses until the next billing cycle. Direct connections can still use STUN. [Xirsys plans](https://xirsys.com/pricing)
2. In Render, open the `flowdrop-api` service’s **Environment** tab. Set `TURN_ENABLED=1` along with `XIRSYS_IDENT`, `XIRSYS_SECRET`, and `XIRSYS_CHANNEL=flowdrop`. Enter credential values directly in Render and choose **Save, rebuild, and deploy**. [Xirsys TURN API](https://docs.xirsys.com/api/turn) · [Render environment settings](https://render.com/docs/configure-environment-variables)
3. Open a fresh transfer room on two different networks, approve the receiver, and transfer a small file. FlowDrop displays **TURN relay** if a relayed route is selected, or **Direct P2P** when it finds a direct route.

Render sends the Xirsys account secret over HTTPS to issue temporary credentials. Approved room members receive only the short-lived WebRTC credentials. If the provider is unavailable, FlowDrop keeps STUN discovery available. Relay traffic counts toward the provider’s hard cap, so the free plan is suitable for small transfers.

## Self-hosted TURN

FlowDrop also supports the coturn shared-secret credential format. Use `TURN_URLS` and `TURN_SHARED_SECRET` with `TURN_ENABLED=1` to select it. Configure `use-auth-secret`, a private `static-auth-secret`, allocation quotas and bandwidth caps on your publicly reachable relay. Django rate limits requests to the credential endpoint and requires an approved room capability. Set `TURN_ENABLED=0` to stop new credential issuance. Disable allocations at the relay itself to stop current relay traffic. [coturn configuration](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)
