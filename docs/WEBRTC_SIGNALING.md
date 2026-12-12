# WebRTC signaling

A browser opens the room WebSocket from an allowed origin and sends `{"type":"join_room","token":"…"}` within eight seconds. The consumer binds a participant and stores a connection lease. A newer tab replaces the older lease. Pending peers can become visible to the sender but must receive approval before the consumer forwards SDP or ICE.

```mermaid
sequenceDiagram
    participant S as Sender
    participant D as Django Channels
    participant R as Receiver
    S->>D: join_room with sender capability
    R->>D: join_room with receiver capability
    D-->>S: peer_joined
    S->>D: Approve receiver through REST
    D-->>R: room_changed
    R->>D: peer_ready
    D-->>S: peer_ready
    S->>D: offer and negotiation UUID
    D-->>R: offer
    R->>D: answer with matching UUID
    D-->>S: answer
    S<<->>R: ICE via room relay
    S<<->>R: DTLS and DataChannel directly or via TURN
```

The sender generates offers and fresh connection generation IDs. The receiver answers. ICE candidates are held until the local description has been published, or buffered until the remote description is ready. A generation change discards earlier candidates. The server checks message structure, role, generation syntax, and the current source and target leases.

Heartbeats refresh leases. Socket reconnects use capped exponential backoff with jitter. An open DataChannel can continue during a signaling-only outage. If the peer fails, FlowDrop replaces the connection, gathers fresh ICE credentials, and opens a new DataChannel. Brief disconnects get a grace period. **Retry connection** replaces the peer connection immediately and exercises the same resume logic. The UI looks up the actual selected candidate pair to display direct or relayed connectivity when both candidates are available.
