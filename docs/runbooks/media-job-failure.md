# Runbook: failed media processing

## Symptoms
- Upload succeeded but the asset remains uploaded or becomes failed.
- A job reaches its retry limit.
- FastAPI returns 401/5xx or ffprobe cannot inspect the file.

## Triage
1. Confirm the file exists beneath the API DATA_DIR/media directory and its content type is MP4 or WebM.
2. Inspect GET /api/v1/admin/jobs for attempts, result mode and lastError.
3. Check MEDIA_ENGINE_URL and confirm the API and media engine have the same MEDIA_ENGINE_TOKEN.
4. Check FastAPI /healthz and confirm ffprobe/ffmpeg are installed in the container.
5. A status=mocked result means no media inspection/transcode occurred.

## Recovery
Restore the processor, then call POST /api/v1/admin/jobs/{jobId}/retry. Retries are bounded. Investigate a failed job before creating another job with a new idempotency key.

## Safety
A failed or metadata-only job must not make a draft publishable. Publishing requires asset.status=ready.
