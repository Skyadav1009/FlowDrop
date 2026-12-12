# Security

## Trust boundaries

- HTTPS and WSS protect control traffic on the public deployment. WebRTC's DTLS connection protects file data, including when TURN relays packets.
- Pairing codes open only a pending slot. Compare the receiver's pairing ID over a trusted channel before approval. High-entropy invitation and role credentials are distinct. The server stores token hashes. The link fragment avoids routing credentials through HTTP access logs and is removed after the browser reads it.
- Registered access tokens are short-lived and held in memory. Refresh rotation uses a Strict HttpOnly cookie, Secure in production, scoped to the auth path. Cookie-changing requests require the configured Origin. An in-flight access token can remain valid for its short remaining lifetime after logout.
- REST validates membership, role, request shape and metadata sizes. Body parsing accepts JSON for application endpoints. The WebSocket checks origin, authentication deadline, current room membership, role, negotiation UUID and payload type and size.
- Filename normalization removes path separators, control characters and designated Windows device names. The receiver only exposes files for a user-initiated save after verifying SHA-256.

## Operational exposure

The browser trusts the served frontend and signaling operator. A malicious approved sender can choose the original file and digest, so the checksum provides integrity relative to the offer. Local browser compromise or application-origin XSS could expose IndexedDB capabilities. Host the frontend on its own origin, deliver the production CSP, and audit dependencies. Room metadata exposes filenames, sizes and digests to the operator. SDP and ICE exchange may reveal endpoint information to the approved peer.

DRF's cache-based throttles and per-socket budgets are suitable for limiting ordinary abuse in the MVP. They depend on accurate proxy configuration and do not form a distributed denial-of-service defense. A code guess can occupy the pending slot until the sender rejects it. Add edge request/connection limits before wider public exposure. TURN deployment needs relay-side bandwidth and allocation limits. Scope logging to event kinds and request outcomes. Never log payloads, credentials, or SDP.

Committed room and transfer transitions emit JSON audit events with the event kind and transfer UUID. The database also retains transfer event timestamps under the normal metadata retention policy.

SQLite and single-process signaling are useful for local development. Review incident recovery, operational monitoring, access logs, backup retention and penetration testing before any production claim.
