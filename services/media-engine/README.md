# StreamSphere media engine

A bounded FastAPI service for two assessment responsibilities:

- **Media inspection:** validates MP4/WebM uploads, uses `ffprobe` when installed, and extracts a JPEG thumbnail with `ffmpeg` when available.
- **Recommendations:** provides category-affinity ranking with a cold-start fallback.

The API authenticates internal calls with `X-Internal-Token`. It does not persist media or business records. The Express API remains the owner of StreamSphere state.

## Run

```bash
python -m venv .venv
# activate the environment
pip install -r requirements.txt
MEDIA_ENGINE_TOKEN=local-demo-token uvicorn app.main:app --reload --port 8100
```

Install FFmpeg separately to enable media probing and thumbnail extraction. Without it, the service returns `status=mocked` and explicitly reports that it did not inspect or transcode the file.

**Transcoding boundary:** this release does not generate HLS/DASH renditions. The player streams the original uploaded MP4/WebM or an allowlisted external test asset. Do not present a metadata-only or thumbnail job as a completed transcode.
