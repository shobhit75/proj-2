# StreamSphere verification evidence

## GitHub Actions

| Repository | Run | Verified jobs | Result |
|---|---|---|---|
| StreamSphere | https://github.com/shobhit75/proj-2/actions/runs/50120212044 | Express syntax + tests; Next.js TypeScript check + production build; FastAPI pytest | Passed |
| AI Combined | https://github.com/shobhit75/ai_combined/actions/runs/50120095681 | Python compile check + pytest, including structured response format schema | Passed |

## Coverage in the current baseline

- Subscription expiry and Free-tier fallback for playback entitlements.
- Premium playback allowed while the plan is active and denied after expiry.
- HMAC playback token signature tampering and expiry rejection.
- Concurrent-device limit logic.
- Cold-start recommendation ordering and exclusion of watched content.
- Atomic file-store initialization and serialized concurrent updates.
- Password hash verification and the centralized AI client contract.
- Metadata assistant structured JSON request format.
- FastAPI media-type validation, explicit ffprobe-missing fallback, recommendation ranking and watched-title exclusion.

## Known gaps in evidence

The current verified CI suite is not a substitute for all 15 assessments. Browser-driven Playwright journeys, full Express route authorization tests, real CDN/storage/payment integration tests, media outage/load tests, backup/restore drills, multi-instance concurrency tests and production deployment checks remain outstanding.

The current file-backed repository is intentionally single-instance and no production database is provisioned. Do not use it with real subscriber data, licensed media, or real payments.
