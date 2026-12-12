# Testing and benchmarks

## Automated checks

From `backend`, run `python manage.py check`, `python manage.py makemigrations --check --dry-run`, `python manage.py test` and `python manage.py spectacular --validate --file <output.yaml>`. From `frontend`, run `npm test`, `npm run build`, and `npm run test:e2e` with Chromium installed. The Playwright config can start both services when ports 8000 and 5173 are available. Apply local migrations before launching the tests. Set `FLOWDROP_PYTHON` if the backend interpreter is outside the default virtualenv, and `FLOWDROP_CHROMIUM` if using system Chrome.

The backend suite validates pairing and history permissions, expiration, database constraints, JWT rotation, throttling and real ASGI signaling isolation. Vitest covers framing above 4 GiB, offset reconciliation, throughput, duplicate handling and backpressure. Playwright uses real WebRTC and downloads OPFS-backed files whose SHA‑256 it checks independently. See [project status](PROJECT_STATUS.md) for the outcomes on this workstation.

## Large-file benchmark

Keep the fixture directory out of source control. The generator checks free space, refuses to overwrite a file and requires `--allow-large` for fixtures of at least 1 GiB.

```text
python scripts/generate_test_file.py 1mb bench-data/flowdrop-1mb.bin
python scripts/generate_test_file.py 10mb bench-data/flowdrop-10mb.bin
python scripts/generate_test_file.py 100mb bench-data/flowdrop-100mb.bin
python scripts/generate_test_file.py 1gb bench-data/flowdrop-1gb.bin --allow-large
python scripts/generate_test_file.py 10gb bench-data/flowdrop-10gb.bin --allow-large
```

Create `bench-data` first. Test each size incrementally. Provision space for the source file, receiver OPFS staging, and exported copy. Use regular browser profiles. Record browser and OS, available disk space, negotiated transport, source size and full digest.

For an automated localhost run, set `FLOWDROP_BENCH_FILE` to the absolute fixture path and run `npm run test:e2e -- --grep "opt-in file benchmark"`. The test streams SHA-256 from the source and download, and reports duration, throughput, sampled receiver-page JavaScript heap, reconnections and repeated payload bytes. The heap metric excludes worker, native WebRTC, browser and OS memory.

1. Start a room and accept the file. Record source hashing time, active transfer duration, average throughput, receiver verification time, and end-to-end duration.
2. Use Chrome Task Manager to sample tab and worker memory while transferring. Keep DevTools off for baseline runs and note the sampling interval. Advanced profiling can use the browser's heap tooling in a separate run.
3. At a saved checkpoint, capture verified and transferred bytes and interrupt the connection. After reconnection, record the receiver's agreed offset and reconnect count. Subtract the resumed offset from the latest sender transmitted offset to estimate retransmitted file bytes. DataChannel transport stats can include headers and control overhead.
4. Export the file and run `python scripts/compare_files.py <source> <destination>`.
5. Repeat with sender reload, receiver tab closure, browser process restart, a slow disk and a signaling restart. Record each result separately from the uninterrupted baseline.

The supplied browser test authenticates with test-local credentials and runs loopback peers. Test real cross-device NAT paths, mobile browsers, TURN, host failures and disk pressure separately before rollout.
