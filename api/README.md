# StreamSphere Express API

The API is the authoritative business layer for the streaming prototype. It owns authentication, catalog workflows, subscription state, playback entitlements, playlists, watch progress, media upload metadata and the retry-safe job registry.

## Run locally

```bash
cp .env.example .env
npm install
npm run check
npm test
npm start
```

The API starts on port 8001 by default. Health checks are `GET /healthz` and `GET /ready`. Interactive API docs are exposed by the parent Next.js OpenAPI page and the Postman collection.

## No database service

StreamSphere persists its demo state in `DATA_DIR/state.json`, using serialized writes and atomic temporary-file renames. Uploaded test files are stored under `DATA_DIR/media/`. There is no PostgreSQL, Redis or paid database service in this deployment.

This file-backed adapter is deliberately scoped to a **single API process / single instance**. It is not a distributed transaction manager, has no cross-instance lock, and is not suitable for real subscription, customer or media workloads. Render's free filesystem is ephemeral; exports/backups or an attached persistent disk are required to keep demo edits across redeploys. Do not store real customer data or valuable media here.

## Demo identities

All demo users use the password `DemoPass123!`:

| Role | Email |
|---|---|
| Viewer with active Standard plan | `viewer@streamsphere.test` |
| Viewer with expired Premium plan | `expired@streamsphere.test` |
| Content editor | `editor@streamsphere.test` |
| Media operations engineer | `mediaops@streamsphere.test` |
| Subscription support | `support@streamsphere.test` |
| Administrator | `admin@streamsphere.test` |

The password hashes are created on first startup with Node's scrypt. Sessions are random opaque tokens, stored by SHA-256 digest and delivered only as HTTP-only cookies. Mutating browser requests require the session CSRF token.

## Playback security

Creating a playback session checks published content, asset readiness, the effective (non-expired) subscription tier and the plan's concurrent-device limit. It returns a short-lived HMAC-signed URL token. The media endpoint verifies its signature and expiry **and re-checks the current subscription entitlement on every request/range**. Replaying an old URL after subscription expiry therefore fails, even before the token's own expiry.

This is a demonstrator. A production CDN must validate signed cookies/tokens at the edge and enforce revocation/expiry consistently across renditions.

## Central AI

`POST /api/v1/ai/ask` calls the existing shared `ai_combined` service. The app key is injected server-side via `AI_APP_KEY`; it is never sent to the browser. Configure `AI_GATEWAY_URL`, `AI_APP_KEY` and optionally `AI_MODEL` after registering StreamSphere in the shared Secrets service and configuring a provider.

When missing, the route returns HTTP 503; there is no fake LLM fallback. The recommendation endpoint can call the FastAPI media engine, but always has a deterministic local cold-start fallback.

## File uploads and processing

Upload only test MP4/WebM clips up to `MAX_UPLOAD_MB`. Jobs use idempotency keys, a bounded attempt count and backoff. The FastAPI service uses ffprobe and ffmpeg if installed; without these tools it returns a clearly labelled mock. This version does not create HLS/DASH renditions; original files or the allowlisted public test asset are used for playback.

## Important warning

This is a working educational prototype, not a commercial OTT service. Sandbox subscription changes do not charge money. Test assets are not a licensed content catalogue. Use only media you own or are explicitly allowed to use.
