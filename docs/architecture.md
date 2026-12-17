# StreamSphere architecture

## Service topology

```mermaid
flowchart LR
  Viewer[Viewer / role portals] --> Web[Next.js App Router]
  Web -->|HTTPS cookie + CSRF| API[Express REST API]
  API --> State[(Atomic JSON state file)]
  API --> Media[(Local media files)]
  API -->|Signed short-lived playback token| Gate[Playback authorization]
  Gate --> API
  API -->|Internal token + multipart| Py[FastAPI media engine]
  Py --> FF[ffprobe / ffmpeg optional]
  API -->|X-App-Key server-side| AI[Central AI Combined]
```

## Data ownership

| Domain | Owner | Storage |
|---|---|---|
| Users, sessions and roles | Express API | state.json |
| Catalogue and metadata | Express API | state.json |
| Assets and upload metadata | Express API | state.json |
| Uploaded test media | Express API | DATA_DIR/media |
| Processing jobs | Express API | state.json |
| Subscriptions and entitlements | Express API | state.json |
| Playlists and watch progress | Express API | state.json |
| Playback sessions and audit events | Express API | state.json |
| Media inspection and recommendations | FastAPI | Stateless processing |
| AI inference | AI Combined | Shared Secrets/provider configuration |

FastAPI does not become a second source of truth. It receives media bytes or a bounded catalogue/progress snapshot and returns processing/recommendation results; Express remains the owner of the resulting business state.

## File-backed backend decision

This implementation intentionally uses a coded JSON-file repository rather than provisioning PostgreSQL or Redis. Writes are serialized inside one Node process and committed using a temporary file followed by an atomic rename. The media queue is also stored in the JSON state and contains idempotency keys, retry counts, retry timing and failure details.

This is a single-process demonstration adapter, not a relational database or distributed queue. It has no cross-instance lock, relational constraints, database isolation or multi-instance consistency. Run one API instance only. Render Free uses an ephemeral filesystem, so deploys/restarts can reset demo state and uploaded files. Local Compose uses a named volume. Replace this adapter with a transactional store before multi-user commercial use.

## Playback security

1. A viewer requests a playback session for a published title.
2. Express checks asset readiness, the current non-expired subscription, the allowed content tier and the plan's concurrent-device cap.
3. The API creates a server-owned playback session and a short-lived HMAC-signed media token.
4. The media endpoint validates token signature and expiry, session state and ownership, and the current entitlement on each media or range request.
5. An expired or revoked subscription cannot use a previously issued URL to keep watching a protected title.

The signed URL is a prototype mechanism. A production CDN must enforce edge token validation and consistent revocation across every rendition.

## Media processing

FastAPI accepts bounded MP4/WebM uploads, inspects them with ffprobe where available, and can extract a thumbnail with ffmpeg. This release does not generate HLS/DASH renditions. If ffprobe is unavailable, the processor explicitly returns a mocked metadata-only result; the asset is not marked ready. The original uploaded MP4/WebM remains the playback source.

## Central AI

The Express API calls the single shared AI Combined endpoint. It injects the StreamSphere app key server-side and includes only the relevant catalogue, watch history or editorial context. Viewer guidance and metadata suggestions share the central provider path. Metadata suggestions request structured JSON with response_format=json_object. The browser never receives the AI app key or provider credential.

## Security boundaries

- Scrypt password hashes; opaque random sessions, stored by SHA-256 digest.
- HTTP-only SameSite cookies and per-session CSRF token for mutations.
- Express role checks for viewer, content_editor, media_operations, subscription_support and administrator.
- User-owned playlists, progress and playback sessions are scoped by user ID.
- Short-lived signed playback links with entitlement revalidation.
- MP4/WebM allowlist and bounded upload size.
- Internal token for FastAPI calls; shared AI app key remains server-side.
- Sandbox subscription changes do not call a payment provider.
