# FlowDrop interview preparation

## Two-minute introduction

I built FlowDrop to explore how Django can coordinate large file transfers while browsers exchange and store the file data. The sender creates a room with an expiring invitation. The receiver joins through a code or invite, and the sender compares a pairing ID and approves the participant. Django REST Framework handles metadata, permissions and history. Django Channels forwards WebRTC offers, answers, and ICE candidates through an authenticated, room-scoped WebSocket.

Once the peers open a WebRTC DataChannel, the sender reads the source incrementally and sends binary frames in a bounded window. The receiver verifies each block, writes and flushes it to OPFS from a Web Worker, commits the offset and digest in IndexedDB, and only then acknowledges it. If a peer connection is replaced, the receiver rechecks the physical staged bytes and asks the sender to start at the last contiguous verified offset. The sender uses a full SHA-256 digest to verify any reselected source. Afterwards the receiver hashes the complete staged file before exposing it as a download.

I chose SQLite and the in-process channel layer for simple local development. PostgreSQL and Redis give a scaled deployment durable metadata and shared signaling. My tests cover Django authorization and transitions, TypeScript framing and backpressure, and real Chromium peers transferring and recovering files with independent checksum comparisons. I distinguish those measured results from the 10 GiB design target and the browser, network and storage failures that still need validation.

## Architecture choices

Using Django for metadata keeps database writes and server bandwidth independent of file size. Relaying everything through a web server would simplify NAT traversal, but would consume bandwidth twice and add an upload surface. A separately configured TURN relay can address hard NAT cases while forwarding encrypted transport packets.

A single ordered reliable channel and one uncommitted block simplify offsets, memory limits, and recovery. Pipelining several blocks would improve throughput at higher round-trip times, at the cost of another sliding-window protocol and more complex disk coordination. A worker plus OPFS provides explicit checkpoint flushes. Native save-picker streams are useful for export, while their atomic-write model complicates incremental crash recovery.

The browser and server keep different state. Server transitions serve history and authorization. Only a receiver-local disk checkpoint can authorize the resume offset. A shared PostgreSQL row lock serializes each room without serializing independent sessions. An in-memory channel layer keeps local setup simple. Redis is the path to shared routing across ASGI workers.

## Django and data modeling

1. **What is a Django project?** A project bundles settings, entry points and URL routing. FlowDrop's project is `backend/config/`.
2. **What is a Django app?** An app packages a domain. `backend/accounts/` owns account behavior and `backend/transfers/` owns rooms and sessions.
3. **How does an HTTP request reach a view?** The ASGI application invokes Django middleware, the URL resolver chooses the view, and DRF runs parsing, authentication, permissions and throttles before executing the handler. See `backend/config/asgi.py` and `backend/transfers/views.py`.
4. **Why define a user model early?** Relationships and migration dependencies bind to `AUTH_USER_MODEL`. Set it before the first migration to avoid rebuilding foreign keys. See `backend/accounts/models.py`.
5. **What belongs in a migration?** The versioned model schema operations and any required data transformations. Compare `backend/transfers/models.py` with `backend/transfers/migrations/0001_initial.py`.
6. **How do migration generation and application differ?** `makemigrations` compares model state with recorded migration state. `migrate` applies recorded operations to the configured database. See `backend/manage.py`.
7. **When are QuerySets evaluated?** A QuerySet builds a query lazily until operations such as iteration, `first()`, or aggregate evaluation require results. See `backend/transfers/services.py`.
8. **When would you use select_related?** Use it for SQL joins across single-valued relations. Room authorization loads the participant and its room together in `backend/transfers/services.py`.
9. **When would you use prefetch_related?** Use it to load multi-valued relations in a bounded number of queries. History prefetches each transfer's files in `backend/transfers/views.py`.
10. **Why use a UUID for a room?** It gives each room a unique opaque URL identifier. Authorization still requires a role capability. See `backend/transfers/models.py`.
11. **Why use a positive bigint for size?** Ordinary 32-bit counters are too small for 10 GiB. A database check also clamps reported progress to the corresponding file size. See `backend/transfers/models.py`.
12. **How is two-participant capacity enforced?** A check limits roles and a unique constraint gives each role at most one slot per room. See `backend/transfers/models.py`.
13. **Why store history as separate rows?** Each account can delete its own reference independently of the other account's history. See `HistoryEntry` in `backend/transfers/models.py`.
14. **How are stale rooms and rows retired?** Expiry is checked when authorizing access. A management command releases stale leases and removes old records under retention policy. See `backend/transfers/management/commands/cleanup_transfers.py`.

## REST, security and consistency

15. **What does DRF provide here?** Request parsing, validation, authentication, permissions, serialization, throttling and pagination. See `backend/config/settings/base.py`.
16. **What is a serializer's boundary?** It parses and validates external fields and represents results. Authorization or business effects belong in permissions and services. See `backend/transfers/serializers.py`.
17. **How do authentication and authorization differ?** Authentication establishes an account or room capability. Authorization checks resource, role, expiration and approval. See `backend/transfers/permissions.py`.
18. **What makes a room a capability-based resource?** A random bearer token grants one participant's role-scoped access until room expiry. Possession of a room UUID or pairing code alone gives only the opportunity to request pairing. See `backend/transfers/services.py`.
19. **Where is the refresh token?** In a path-scoped HttpOnly, Strict cookie, with the Secure attribute in production. The access token is held in frontend memory. See `backend/accounts/views.py` and `frontend/src/services/api.ts`.
20. **Why rotate refresh tokens?** Rotation and blacklisting make a previously consumed refresh token unusable and let logout revoke the current refresh token. See `backend/accounts/views.py`.
21. **How does this project handle CSRF?** Cookie-changing endpoints require an explicit allowed Origin. Django's middleware protects Django admin forms. Room operations require an explicit private request header. See `backend/accounts/views.py` and `backend/config/settings/base.py`.
22. **How does middleware differ from permissions?** Middleware applies to broad request concerns like security headers. Permissions enforce resource-level decisions where the room and caller are known. See `backend/config/settings/base.py` and `backend/transfers/permissions.py`.
23. **What race exists when two receivers join?** Both could observe an empty receiver slot. The service locks the room during the transaction and the database enforces unique roles. See `backend/transfers/services.py`.
24. **What does atomic mean here?** Related metadata updates commit together or roll back. Creating a room creates its sender, queue and audit event in one database transaction. See `backend/transfers/services.py`.
25. **What is idempotence?** Repeating an operation has the same effective outcome. A repeated final receiver report with the same digest and offset returns the same final result. See `record_file` in `backend/transfers/services.py`.
26. **What does a backend progress sample represent?** A status report from an authorized receiver. The next resume still requires a fresh disk check on the receiver. See `backend/transfers/services.py` and `frontend/src/lib/transfer/receiver.ts`.
27. **How are filenames made safe?** Strip reserved characters and path separators, normalize Unicode, handle device names and cap length. See `backend/transfers/validators.py`.
28. **What does rate limiting accomplish?** It reduces repeated code guesses and abusive room requests. Cache-backed limits depend on the deployment's proxy identity and cache configuration. See `backend/config/settings/base.py`.

## ASGI and networking

29. **How do WebSockets differ from ordinary HTTP requests?** They provide an upgraded duplex connection for multiple messages without repeated request/response lifecycles. See `backend/transfers/consumers.py`.
30. **How do WSGI and ASGI differ?** WSGI's synchronous request/response interface serves Django HTTP. ASGI models asynchronous, long-lived connections such as WebSockets alongside HTTP. See `backend/config/asgi.py` and `backend/config/wsgi.py`.
31. **What role does Daphne play?** It hosts the ASGI application and translates HTTP and WebSocket traffic into the application interface. See `render.yaml`.
32. **What does Channels provide?** Protocol routing, consumers and a layer for distributing room events. See `backend/config/asgi.py` and `backend/transfers/consumers.py`.
33. **Why use async and await?** Consumers wait for IO cooperatively so unrelated sockets can progress during awaits. See `backend/transfers/consumers.py`.
34. **What blocks an event loop?** Synchronous or CPU-heavy work on its thread prevents other coroutines from being scheduled. FlowDrop moves synchronous ORM access through `database_sync_to_async` in `backend/transfers/presence.py`.
35. **What is a channel layer group?** It is a logical fan-out address. The current peer connection lease and role determine which member receives the signaling payload. See `backend/transfers/consumers.py`.
36. **Why Redis for multiple workers?** An in-memory layer exists in one process. Redis carries group messages across worker boundaries. See `backend/config/settings/base.py`.
37. **What is WebRTC signaling?** Exchanging connection descriptions and connectivity candidates outside the WebRTC protocol itself. Django forwards that information over authorized room sockets. See `frontend/src/lib/webrtc/peer.ts`.
38. **What is SDP?** A description of an endpoint's session and transport parameters. The sender offers and the receiver answers. See `frontend/src/lib/webrtc/peer.ts`.
39. **What is ICE?** Candidate gathering and connectivity checks select a workable endpoint pair through NATs and firewalls. See `frontend/src/lib/webrtc/peer.ts`.
40. **What is STUN used for?** It can report an endpoint's server-reflexive address as one candidate. Direct connectivity still depends on the networks and ICE checks. See `backend/transfers/views.py`.
41. **What is TURN used for?** It relays packets when a viable direct ICE route is absent. Access-controlled short-lived credentials limit new allocations. See `backend/transfers/views.py` and `docs/DEPLOYMENT.md`.
42. **How are simultaneous offers avoided?** The sender initiates and the receiver answers. Each negotiation has a generation ID and older candidates are ignored. See `frontend/src/lib/webrtc/peer.ts`.
43. **How do stale socket leases recover?** Heartbeats update the current lease. Timeout closes silent sockets and a newer client supersedes the lease at auth time. See `backend/transfers/presence.py`.

## Transfer integrity and operations

44. **Why a binary frame?** It carries exact offsets and bounded payloads without JSON or Base64 expansion. See `frontend/src/lib/transfer/protocol.ts`.
45. **How does file chunking limit memory?** The sender takes a bounded slice, sends small frames and waits for a committed acknowledgement before advancing. See `frontend/src/lib/transfer/sender.ts`.
46. **What is backpressure?** The producer slows down when the downstream buffer or receiver is busy. FlowDrop combines DataChannel buffered-byte thresholds with a block acknowledgement window. See `frontend/src/lib/transfer/wire.ts`.
47. **Why hash the whole source before offering it?** A reload can require reselecting the source. A full digest detects modified contents anywhere in the file. See `frontend/src/lib/transfer/sender.ts`.
48. **Why use block digests as well?** They verify checkpoint ranges individually and allow the recovery worker to locate a contiguous valid prefix. See `frontend/src/workers/disk.worker.ts`.
49. **Why avoid a single Web Crypto digest call on the full file?** A full input buffer would grow with file size. The worker feeds slices to an incremental SHA-256 implementation. See `frontend/src/workers/disk.worker.ts`.
50. **What is the durability order?** Verify the block, write and flush OPFS, commit checkpoint and block digest to IndexedDB, then acknowledge. See `frontend/src/lib/transfer/receiver.ts`.
51. **How do you reconcile an interrupted disk write?** Read physical length and validate block digests in order. Trim uncommitted or corrupt trailing bytes and roll back checkpoint metadata. See `frontend/src/workers/disk.worker.ts`.
52. **How does resume avoid retransmitting verified ranges?** The receiver sends the verified offset with the file ID and digest. The sender validates it and starts its next `File.slice()` at that byte. See `frontend/src/lib/transfer/sender.ts`.
53. **Why separate connection from transfer state?** A peer transport can change while the file remains paused, or signaling can fail while bytes still flow. See `frontend/src/lib/transfer/session.ts` and `frontend/src/lib/webrtc/peer.ts`.
54. **Why stage in OPFS?** Synchronous worker writes allow explicit flush and predictable random access during recovery. Export can then stream to a user-chosen destination. See `frontend/src/lib/storage/opfs.ts`.
55. **What would you measure before scaling?** Concurrent rooms, request and event latency, relay egress, retransmission, throughput, and memory. The existing procedure is in `docs/TESTING.md`.
56. **How do tests prove actual file delivery?** Playwright pairs independent peers, uses actual file inputs, retrieves browser downloads and computes SHA-256 in Node. See `frontend/e2e/transfer.spec.ts`.
57. **How do you validate a release?** Install from pinned definitions, apply migration checks, run the backend and frontend suites, build, and smoke-test the real TLS service and NAT paths. See `.github/workflows/ci.yml` and `docs/DEPLOYMENT.md`.
58. **Which tests isolate business rules from browser behavior?** Django tests isolate authorization and transactional state. Vitest isolates framing and checkpoints. Playwright exercises the real system across browsers. See `backend/transfers/tests/` and `frontend/src/lib/transfer/protocol.test.ts`.
