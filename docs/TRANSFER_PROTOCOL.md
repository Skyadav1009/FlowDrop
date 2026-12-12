# Transfer protocol v1

The reliable, ordered channel is labeled `flowdrop-v1`. JSON control frames remain small. Binary file chunks include a 20-byte network-order header. The room binds the session, and the current accepted file binds all binary frames in that direction.

| Offset | Field |
|---|---|
| 0–1 | Unsigned magic `0x4644` |
| 2 | Version `1` |
| 3 | Reserved, zero |
| 4–11 | Unsigned 64-bit file offset |
| 12–15 | Sequence number derived from the offset and chunk size, modulo 2³² |
| 16–19 | Unsigned payload length |
| 20 onward | Raw bytes |

The negotiated chunk size defaults to 16 KiB and uses a smaller power of two when the SCTP message limit requires it. The sender reads each 1 MiB block with `File.slice()`, transmits binary chunks, then sends the block SHA‑256. It waits for the receiver's committed-block acknowledgement before reading the next block. DataChannel high- and low-water limits further constrain the sender queue. The receiver's message handlers process sequentially under separate message-count and byte limits.

```mermaid
sequenceDiagram
    participant S as Sender
    participant R as Receiver
    participant D as OPFS worker and IndexedDB
    S->>R: offer with identity, metadata, and full digest
    Note over R: User accepts the file
    R->>S: resume_request with offset 0
    S->>R: resume_accepted
    loop One application window at a time
        S->>R: Binary chunks
        S->>R: block with SHA-256
        R->>D: Check hash, write, flush, commit checkpoint
        R-->>S: ack with verified offset
    end
    S->>R: end
    R->>D: Hash staged file and record verification
    R-->>S: done with matching digest
```

Other control events are `skip`, `pause`, `resume`, `cancel` and `error`. The receiver skips the currently offered file before accepting it. The sender can skip a future file through the room API. Transfer-level cancellation is also recorded through REST. Duplicate committed chunks and acknowledgements are ignored or answered idempotently. Gaps, unexpected roles, invalid frame sizes, mismatched digests and data outside an accepted window stop the file. A zero-byte file goes directly from accepted offset zero to final verification.
