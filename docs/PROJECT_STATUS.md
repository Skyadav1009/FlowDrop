# Project status

Verified locally on December 12, 2026, on Windows with Python 3.11.9, Node 24.21.0, Chrome 158.0.8127.109 and Edge 158.0.4370.61.

## Implemented

- Django REST and ASGI signaling with guest room capabilities, account JWT rotation, sender approval, pairing codes, link invitations, QR, per-room role checks and expiry.
- Ordered WebRTC binary transfer with bounded buffers, sequential multi-file queues, file skip, receiver acceptance, pause, resume, cancellation and selected ICE transport reporting.
- Full and block SHA-256, OPFS staging, disk flush before IndexedDB checkpoint commit, checkpoint revalidation and rollback, and stream-based export through the native picker when available.
- Recovery across peer reconnection, tab reload and supported browser restarts, including strong source file verification on reselection.
- Responsive dark and light UI, account history, recovery management, deployment and CI templates, OpenAPI, architecture notes and 58 interview questions with answers.

## Verification

| Check | Result |
|---|---|
| `python manage.py migrate`, `check` and `makemigrations --check --dry-run` | Passed on SQLite |
| `python manage.py collectstatic --noinput` | Passed |
| `python manage.py spectacular --validate --file <output.yaml>` | Passed |
| `python manage.py check --deploy --fail-level WARNING` | Passed with explicit test production settings and HSTS include-subdomains and preload flags enabled. The default host-scoped HSTS configuration emits the two corresponding Django advisory warnings |
| `python manage.py test` | 11 passed |
| `npm test` | 7 passed |
| `npm run build` | Passed |
| `npm audit --audit-level=moderate` | Zero reported vulnerabilities after updating the dependency pins |
| `npm run test:e2e -- --reporter=line,json` with `FLOWDROP_BENCH_FILE` | 6 passed, including the benchmark |
| `npm run test:e2e -- --grep "link pairing"` with `FLOWDROP_CHROMIUM` set to Edge | 1 passed, covering a nonempty file and a zero-byte file |

### Browser results

| Scenario | Observed outcome |
|---|---|
| Invitation link and sequential delivery | Source and download digests matched for a 33,300-byte file and a zero-byte file |
| Sender reload and receiver process restart | Paused a 40 MiB file, reloaded the sender page, closed Chrome on the receiving side, and relaunched with the same regular profile. A different same-size source was rejected. The first resumed binary frame began at byte 2,097,152 and the final digest matched |
| Interrupted signaling and peer channel | Forced the signaling socket and DataChannel to close during a 24 MiB transfer. Both reconnected automatically. The replacement channel began transmission at byte 1,048,576 and the final digest matched |
| Cancellation and room membership | Cancellation preserved a partial checkpoint. The room denied a third participant |
| Storage and backpressure | Simulated low quota blocked acceptance. After restoring available quota, the test stalled the first disk commit and observed that the sender stopped at one 1 MiB block. A future queued file was skipped, and the active file's digest matched |
| Largest actual transfer | 100 MiB with an independently verified download checksum |

The 100 MiB loopback run took 47.8 seconds from acceptance through verification, averaging 2.09 MiB/s. The sampled receiver page JavaScript heap peaked at 14.8 MiB. Browser-native memory, worker heap, and OS caching were outside that metric. The run recorded zero reconnects and zero repeated payload bytes. The source and downloaded SHA-256 were both `cacfed6dd3c7ef0d0ff21d245463b20f7a6fc94e039ca18f4af81baf7f3b2db2`.

## Decisions and remaining validation

- SQLite and a single-process channel layer keep local setup self-contained. Production templates configure PostgreSQL and leave Redis and TURN optional. Vercel, Render, Neon, and any relay still require operator configuration. Hosted TLS, public NAT traversal, and production PostgreSQL, Redis, and TURN paths were not exercised.
- OPFS checkpoints are bound to the browser profile and site origin. OPFS staging and the exported copy may both use disk space. Physical disk exhaustion, permission revocation, and abrupt browser crashes or power loss remain unverified. Use separate regular browser profiles for a same-machine recovery demo.
- Network recovery was verified through forced browser connection closures on loopback. Wi-Fi changes and public WAN routes need testing with physical devices. The 10 GiB target and the 1 GiB benchmark remain unverified. Docker and hosted CI were configured and their hosted execution was not tested.
- Room access trusts the delivered frontend and signaling service. Rate limiting is best effort at the application layer. A party who learns a valid pairing code can occupy the pending slot until rejected. The browser shows the pairing ID for sender confirmation. See [security](SECURITY.md).

See the [README](../README.md) for exact startup commands and the two-window demonstration, and [testing](TESTING.md) for rerunning the benchmark.

## Implementation plan

1. Establish Django settings, accounts, room capabilities, database invariants and authenticated signaling.
2. Implement the ordered WebRTC data protocol, disk staging and durable checkpoint handshakes.
3. Connect the protocol to pairing, resumable sessions, file queues and account history in React.
4. Run migrations, unit and end-to-end tests. Compare original and received file digests after interruption.
5. Deliver deployment templates, operating instructions and an interview guide. Record measured coverage and outstanding validation.
