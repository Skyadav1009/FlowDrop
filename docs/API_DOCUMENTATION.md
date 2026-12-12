# API

Django generates OpenAPI at `/api/v1/schema/` and exposes Swagger UI at `/api/v1/docs/`. Paths below are relative to `/api/v1/`, except the WebSocket.

| Method | Path | Authorization and purpose |
|---|---|---|
| POST | `auth/register/`, `auth/login/` | Allowlisted Origin. Returns short-lived access JWT and sets HttpOnly refresh cookie |
| POST | `auth/refresh/`, `auth/logout/` | Allowlisted Origin and refresh cookie. Rotates or revokes it |
| GET | `users/me/` | Bearer JWT. Returns profile |
| POST | `rooms/` | Guest or JWT. Creates a room and its queue from JSON file metadata |
| POST | `rooms/join/` | Guest or JWT. Pairing code, or room UUID and invitation. Creates pending receiver |
| GET, DELETE | `rooms/{room_id}/` | Room capability. Reads a snapshot or closes the room as sender |
| POST | `rooms/{room_id}/decision/` | Sender capability. Approves or rejects the identified receiver |
| GET | `rooms/{room_id}/ice-servers/` | Approved room capability. Reads ICE configuration |
| GET | `rooms/{room_id}/transfers/{transfer_id}/` | Approved room capability. Reads metadata |
| POST | `rooms/{room_id}/transfers/{transfer_id}/files/` | Receiver capability. Reports verified offset or terminal file result |
| POST | `rooms/{room_id}/transfers/{transfer_id}/files/{file_id}/skip/` | Sender capability. Skips a file after the current queue head |
| POST | `rooms/{room_id}/transfers/{transfer_id}/actions/{action}/` | Approved room capability. `pause`, `resume`, or `cancel` |
| GET | `history/` | Bearer JWT. Paginated personal history, optional `status` filter |
| DELETE | `history/{transfer_id}/` | Bearer JWT. Removes caller's history entry |
| GET | `health/` | Liveness check |
| WS | `/ws/rooms/{room_id}/` | Allowed Origin, then authenticate with first JSON message |

Send the participant's private credential as `X-Room-Token` on room REST requests. Pairing errors return 400 for malformed input, 404 for unknown or expired invitations, and 409 if the receiving slot is occupied. A closed room returns 410 to a previously authorized member. Throttled requests return 429. DRF returns field errors for invalid data and a `detail` field for standard authorization and operation errors.

Submit room metadata as `{"files":[{"name":"demo.txt","size":1024,"mime_type":"text/plain"}]}`. The response includes the room identity, queue metadata, and sender capability and invitation. The sender forwards the invite to the receiver as a URL fragment. The receiver’s private capability is issued independently.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as Accounts API
    participant T as JWT blacklist
    B->>A: Sign in
    A-->>B: Access JWT and HttpOnly refresh cookie
    B->>A: GET profile using access JWT
    B->>A: Refresh with cookie and allowed Origin
    A->>T: Blacklist old refresh token
    A-->>B: New access JWT and refresh cookie
    B->>A: Logout with current refresh cookie
    A->>T: Blacklist current refresh token
```
