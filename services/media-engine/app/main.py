from __future__ import annotations

import os
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.engine import inspect_and_thumbnail, rank_items

app = FastAPI(
    title="StreamSphere Media Engine",
    version="1.0.0",
    description="Media validation and recommendation service. Transcoding is explicitly optional.",
)
INTERNAL_TOKEN = os.getenv("MEDIA_ENGINE_TOKEN", "")
MAX_BYTES = 50 * 1024 * 1024


def authorize(token: str | None) -> None:
    if not INTERNAL_TOKEN or token != INTERNAL_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid internal service token")


class RecommendationRequest(BaseModel):
    user_id: str = Field(min_length=1, max_length=160)
    contents: list[dict] = Field(default_factory=list, max_length=500)
    progress: list[dict] = Field(default_factory=list, max_length=500)
    limit: int = Field(default=12, ge=1, le=30)


@app.get("/healthz")
def healthz():
    return {"status": "ok", "service": "streamsphere-media-engine"}


@app.post("/v1/process")
async def process_upload(
    asset_id: str = Form(..., min_length=1, max_length=160),
    original_name: str = Form(..., min_length=1, max_length=180),
    content_type: str = Form(..., min_length=3, max_length=80),
    file: UploadFile = File(...),
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
):
    authorize(x_internal_token)
    if content_type not in {"video/mp4", "video/webm"}:
        raise HTTPException(status_code=415, detail="Unsupported media type.")
    chunks = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_BYTES:
            raise HTTPException(status_code=413, detail="Upload exceeds 50 MB.")
        chunks.append(chunk)
    try:
        result = inspect_and_thumbnail(b"".join(chunks), original_name, content_type)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    result["assetId"] = asset_id
    return result


@app.post("/v1/recommendations")
def recommendations(
    body: RecommendationRequest,
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
):
    authorize(x_internal_token)
    return {"items": rank_items(body.contents, body.progress, body.limit), "strategy": "category-affinity+cold-start"}
