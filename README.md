# FlowDrop

**Direct. Secure. Uninterrupted.**

FlowDrop sends files between browsers over WebRTC. Django handles pairing, signaling, and account history. The receiver stages file blocks on local disk and can resume from its last verified checkpoint.

![FlowDrop on desktop](docs/images/flowdrop-home.png)

[View the mobile receive screen](docs/images/flowdrop-mobile.png)

## Local setup

Install Python 3.11 and Node.js 22.12 or newer. Use current Chrome or Edge for the two-window demo. The default configuration uses SQLite and an in-process Channels layer. It requires no hosted services.

### Windows PowerShell

From the project root, install dependencies and start Daphne in the first terminal.

```powershell
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r backend\requirements.txt
Set-Location backend
..\venv\Scripts\python.exe manage.py migrate
..\venv\Scripts\python.exe manage.py runserver 127.0.0.1:8000
```

From the project root in a second terminal, start Vite.

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

### macOS and Linux

Start the Django ASGI development server in one terminal.

```bash
python3.11 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
cd backend
../.venv/bin/python manage.py migrate
../.venv/bin/python manage.py runserver 127.0.0.1:8000
```

From the project root in another terminal, run:

```bash
cd frontend
npm ci
npm run dev
```

Open [FlowDrop](http://localhost:5173). The [Swagger UI](http://127.0.0.1:8000/api/v1/docs/) and [OpenAPI schema](http://127.0.0.1:8000/api/v1/schema/) are served by Django. Use the same frontend hostname for both windows because browser credentials and local staging are scoped to the origin.

## Demonstrate a transfer

1. Open FlowDrop in two independent browser profiles, or one normal and one private window. Private browsing can restrict persistent storage. Use separate regular profiles for a recovery demo.
2. In the sender, select **Send**, choose a file and select **Create transfer**.
3. In the receiver, select **Receive**, enter the code and select **Join transfer**. You can also open the invitation link or scan its QR code.
4. Compare the pairing ID shown on both screens. In the sender, select **Approve receiver**.
5. In the receiver, select **Accept file**. After SHA-256 verification, use **Save as** for a chosen location or **Download** for the browser’s usual download location.
6. Compare the two files using `python scripts/compare_files.py <source> <destination>`.

### Demonstrate recovery

Use a benchmark file large enough to interrupt after a checkpoint. Confirm the receiver’s **Checkpoint saved** message, then select **Retry connection** to replace the peer connection. The dashboard should show **Resuming from** with a positive offset. Download the verified file and compare SHA-256 again.

To demonstrate tab recovery, pause after a checkpoint, reload the sender, close and reopen the receiver room from **Recovery**, and reselect the original source file. The receiver checks the staged blocks before requesting its offset. Select **Resume** if the session was paused. Keep the browser profiles and frontend origin consistent across the demo.

For devices on different networks, use a shared HTTPS deployment. Both devices must have a viable ICE path. Configure a permitted STUN service for public use and see [deployment](docs/DEPLOYMENT.md) if you need optional TURN.

## Architecture

```mermaid
flowchart LR
  S[Sender browser] <-->|"SDP / ICE over WebSocket"| A[Django ASGI and Channels]
  R[Receiver browser] <-->|"SDP / ICE over WebSocket"| A
  A --- P[(SQLite or PostgreSQL metadata)]
  S ==>|"WebRTC encrypted binary frames"| R
  R --> D[(OPFS bytes and IndexedDB checkpoints)]
```

React, TypeScript, Vite and Tailwind CSS provide the client. Django, Django REST Framework, Channels and Daphne run the control plane. The browser uses IndexedDB for recovery records, OPFS for partial bytes and an isolated worker for disk I/O and full-file hashing.

## Configuration and maintenance

Copy `backend/.env.example` to `backend/.env` for local overrides. Set a stable local secret if you want sign-in cookies to survive a backend restart. Production needs PostgreSQL, an explicit HTTPS frontend origin, allowed hosts and a strong Django secret. `REDIS_URL` enables a shared Channels layer and throttle cache. The browser only needs `VITE_WS_ORIGIN` when WebSocket signaling lives at a different origin. See [all settings and deployment steps](docs/DEPLOYMENT.md).

Use `python manage.py cleanup_transfers --retain-days 30` to expire rooms and purge older metadata, and `python manage.py flushexpiredtokens` to purge expired JWT records. Schedule these where your hosting permits.

## Tests and benchmarks

Run `python manage.py test` from `backend`. From `frontend`, run `npm test`, `npm run build`, `npx playwright install chromium` and `npm run test:e2e`. On Windows, use `npm.cmd` and `npx.cmd` if PowerShell blocks the script aliases. You can point `FLOWDROP_CHROMIUM` to an installed Chrome executable. The browser suite creates independent contexts and compares the downloadable result to the source digest.

See the [benchmark procedure](docs/TESTING.md) for 1 MiB, 10 MiB, 100 MiB, 1 GiB and 10 GiB fixtures. Ten GiB is a design target. See [project status](docs/PROJECT_STATUS.md) for measured results.

## Compatibility and limitations

For local ZIP and ZIP64 extraction on Windows, [FlowDrop SmartExtract](https://github.com/Skyadav1009/ProgressiveExtractor/releases/latest) is a separate offline utility with a storage dry-run, NTFS progressive extraction and a recovery journal.

Receiving requires browser support for secure-context OPFS and synchronous worker file handles. **Save as** also requires the native file picker, while **Download** uses an OPFS-backed file snapshot. Browser quotas, storage eviction and disabled site storage can prevent recovery. Staging and export may both occupy disk space. A source file may need to be reselected after a reload. File hashing adds a full read on the sender before sharing and a full read on the receiver before completion.

Pairing codes expire after 15 minutes by default. Room credentials last 72 hours by default. Clear old staged copies from Recovery. See [security](docs/SECURITY.md) for trust boundaries, [architecture](docs/ARCHITECTURE.md) for scaling, and [interview preparation](docs/INTERVIEW_PREPARATION.md) for code walkthroughs.
