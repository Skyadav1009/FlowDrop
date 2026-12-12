# Resume and recovery

The sender computes an incremental SHA‑256 before first offering a file and persists the fingerprint and identity in IndexedDB. On reload the sender may need to reselect the file, which is hashed again. A file that was never offered has no recorded full digest. Do not substitute a different source for an unstarted file in the original queue.

The receiver stores one indexed block record for each verified 1 MiB range, plus the file's current contiguous verified byte offset, last chunk number, protocol version, destination key, identity and timestamp. The worker verifies the block digest, writes at its exact offset, and flushes the synchronous OPFS handle before the main thread updates both records in a strict IndexedDB transaction. OPFS data and IndexedDB live in separate systems. A failure between disk flush and checkpoint commit can leave a trailing block on disk. Recovery truncates it to the verified boundary.

```mermaid
sequenceDiagram
    participant S as Sender
    participant R as Receiver
    participant P as OPFS and IndexedDB
    S->>R: Previously transferred blocks
    R->>P: Flush and checkpoint verified blocks
    Note over S,R: Peer connection interrupted
    S->>R: Reoffer same file and full fingerprint
    R->>P: Check physical length and saved block digests
    P-->>R: Verified contiguous byte offset
    R->>S: resume_request with file ID, SHA-256 and offset
    S->>R: resume_accepted at the same byte
    S->>R: Send subsequent blocks
```

Recovery scans committed blocks in order and compares hashes. Extra or corrupt trailing bytes are truncated. A missing partial file produces an error with instructions to remove the stale recovery entry. After final verification, the OPFS file can be copied out with the native save picker using stream piping, or downloaded as a disk-backed file. Keep the OPFS copy until your export is present.

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> SelectSource: Source needed
    SelectSource --> Preparing: File selected
    Ready --> Preparing: Source available
    Preparing --> Offered: SHA-256 prepared
    Offered --> Resuming: Receiver accepts
    Offered --> Ready: Skip
    Resuming --> Transferring: Checkpoint accepted
    Transferring --> Paused
    Paused --> Transferring
    Transferring --> Verifying: Final block acknowledged
    Verifying --> Ready: File verified
    Ready --> Completed: Queue settled
    Transferring --> Failed: Protocol or storage error
    Transferring --> Cancelled: Cancel
    Failed --> Ready: Replace peer link
```

Peer connection status is independent of this state machine. A recoverable interruption may retransmit the unacknowledged block and takes time to scan persisted data and hash a reselected source. Physical browser crash and power-loss durability depend on the browser, storage, and OS. See [measured scenarios](PROJECT_STATUS.md).
