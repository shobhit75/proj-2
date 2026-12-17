# Runbook: playback entitlement mismatch

## Symptoms
- A protected title returns 402/403 for a viewer.
- A previously issued media URL is replayed after plan expiry.
- A second device is denied with DEVICE_LIMIT_REACHED.

## Triage
1. Sign in using expired@streamsphere.test and attempt the seeded Premium title.
2. Inspect the user's current subscription status and expiresAt in the demo state file.
3. Confirm that the media route validates HMAC signature, token expiry, playback session and current entitlement for every request/range.
4. Use the request ID in API logs. Never log a signed playback token.

## Expected behaviour
- An expired paid plan falls back to the Free tier.
- Free titles may still play.
- Standard/Premium titles are denied after expiry.
- Replaying a signed URL cannot bypass live server-side entitlement validation.
- Revoked or expired playback sessions cannot be refreshed.

## Recovery
Correct the demo subscription through the support workflow, re-authenticate the viewer and create a new playback session. Do not extend a signed token or disable the entitlement check.

## Regression evidence
api/test/domain.test.js covers expired tier fallback, signature tampering, token expiry and device limits.
