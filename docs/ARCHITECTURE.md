# Architecture

FlowDrop runs Django and React as independently deployable applications. Django holds the durable metadata and uses ASGI for WebSockets. Browser peers create a reliable ordered WebRTC DataChannel for the payload. A TURN allocation can carry encrypted traffic when ICE cannot find a direct path.

```mermaid
flowchart LR
    subgraph Control plane
      A[Accounts and REST API] --> P[(PostgreSQL or SQLite)]
      W[Channels WebSockets] --> P
      W <-->|"Group events"| C[In-memory or Redis channel layer]
    end
    subgraph Data plane
      S["Sender · File.slice"] -->|"DataChannel · DTLS and SCTP"| R["Receiver · bounded block window"]
      R --> D[Worker · OPFS sync writes]
      D --> I[IndexedDB checkpoint and digest]
    end
    S <-->|"HTTPS / WSS"| W
    R <-->|"HTTPS / WSS"| W
    S --- A
    R --- A
```

- `backend/accounts` manages registered identities and tokens. A guest can create a room without an account.
- `backend/transfers` owns pairing, participant leases, transfer metadata and room permissions. Database work within consumers uses `database_sync_to_async`.
- `frontend/src/lib/webrtc` handles reconnection and ICE. `frontend/src/lib/transfer` owns the frame protocol and per-file state.
- `frontend/src/lib/storage` keeps a strict IndexedDB transaction for each checkpoint, and `workers/disk.worker.ts` owns OPFS writes and streaming SHA‑256.
- `backend/config/settings` selects local or production dependencies explicitly.

Each room has one sender and one receiver. Each session runs a sequential queue to keep flow control and storage simple. Multiple room sessions remain independent. The backend records outcomes and intermittent progress samples. A benchmark or a production load test should measure database and WebSocket capacity before adding workers. A multi-process rollout needs PostgreSQL, Redis and a shared rate-limiting configuration. PostgreSQL retains room state when a signaling process restarts.
