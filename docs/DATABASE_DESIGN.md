# Database design

```mermaid
erDiagram
  USER o|--o{ TRANSFER_PARTICIPANT : identifies
  TRANSFER_ROOM ||--|{ TRANSFER_PARTICIPANT : admits
  TRANSFER_ROOM ||--|| TRANSFER_SESSION : owns
  TRANSFER_PARTICIPANT ||--o{ TRANSFER_SESSION : sends
  TRANSFER_PARTICIPANT o|--o{ TRANSFER_SESSION : receives
  TRANSFER_SESSION ||--|{ TRANSFER_FILE : lists
  TRANSFER_SESSION ||--o{ TRANSFER_EVENT : records
  USER ||--o{ HISTORY_ENTRY : owns
  TRANSFER_SESSION ||--o{ HISTORY_ENTRY : appears_in
```

Django models live in `backend/accounts/models.py` and `backend/transfers/models.py`. UUIDs identify public resources. A room's role constraint enforces its two participant slots. Queue positions are unique per transfer. Confirmed byte counts are bounded by file and session sizes. Indexed timestamps support expiration queries and history ordering. Pairing codes have a unique constraint and are released on expiration. Invite and participant tokens are stored as hashes.

Mutations acquire the room row lock inside a transaction on PostgreSQL so join, approve, close and updates cannot reorder across workers for the same room. SQLite development uses immediate transactions for write serialization. A file gets a terminal result at most once. Retrying the same final metadata is idempotent. History querysets prefetch files. A personal deletion removes the user's history entry. Shared room metadata then ages out under the retention policy.

The cleanup command releases stale connection leases, expires live sessions after room expiry, and cascades deletion of retained metadata after the configured grace period. Account deletion clears user links from participants and deletes the user's history references.
