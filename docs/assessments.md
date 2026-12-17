# Assessment evidence map

This table records the initial coded baseline honestly. Implemented code is not equivalent to all 15 assessments being complete.

| # | Assessment | Current implementation and remaining evidence |
|---|---|---|
| 01 | Streaming frontend | Next.js catalogue, category/search, player, playlists, watch history, plans, account and role tools. Browser E2E evidence still needed. |
| 02 | Streaming backend APIs | Express routes for catalogue, metadata, assets, jobs, playback, subscriptions, playlists, progress and AI. Broader API boundary tests still needed. |
| 03 | Media database | Coded JSON state and file repository substitute for this prototype; PostgreSQL schema, constraints, SQL transactions and migrations are intentionally not provisioned. |
| 04 | Streaming security | Five roles, scrypt passwords, HTTP-only session cookie, CSRF, plan entitlement and HMAC signed playback token with revalidation. Penetration and E2E evidence still needed. |
| 05 | Python media processing | FastAPI file validation, ffprobe metadata inspection and optional ffmpeg thumbnail. HLS/DASH transcoding is not implemented. |
| 06 | FastAPI recommendations | Category affinity and cold-start ranking, called by Express with a deterministic fallback. Evaluation/benchmark evidence remains. |
| 07 | Playback session engine | Server-side device limit, expiring session, progress sync and per-request entitlement recheck. Distributed concurrency is not covered by the JSON store. |
| 08 | Media integrations | Local test-file adapter, sample CDN proxy, FastAPI media processor, central AI Combined. Real object storage/CDN, payment/email providers are not integrated. |
| 09 | Docker media infrastructure | Compose for Next.js, Express and FastAPI; no PostgreSQL or Redis containers by design. Resource limit and persistent object storage work remains. |
| 10 | Git media workflow | GitHub commit history and CI workflow added; branch protection/release approvals remain configuration work. |
| 11 | Streaming CI/CD | GitHub Actions tests and build checks configured. Automated staging deploy and promotion evidence remain. |
| 12 | Streaming testing | Domain, storage, auth/AI contract and Python tests cover key cases. Browser E2E, concurrency/failure drills and coverage report remain. |
| 13 | Streaming API documentation | OpenAPI file and Postman collection are included; they need periodic reconciliation with the live route set. |
| 14 | Streaming deployment | Free Render blueprint is committed; not yet deployed. HTTPS, storage backup and monitoring evidence remain. |
| 15 | Incident simulation | Entitlement mismatch and media-job failure runbooks are included. CDN latency, media storage outage and playback interruption drills remain. |

The complete 1,500-point project is not claimed as finished. Production database constraints, multi-instance durability, HLS/DASH, real object storage/CDN, payment/email integrations, full E2E/security tests, backup/restore and deployment evidence remain material gaps.
