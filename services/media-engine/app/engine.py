from __future__ import annotations

import base64
import json
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any


def inspect_and_thumbnail(data: bytes, filename: str, content_type: str) -> dict[str, Any]:
    """Inspect a test upload. Transcoding is deliberately not claimed by this service."""
    if not data:
        raise ValueError("The uploaded file is empty.")
    if content_type not in {"video/mp4", "video/webm"}:
        raise ValueError("Only MP4 and WebM test media are accepted.")
    if len(data) > 50 * 1024 * 1024:
        raise ValueError("The upload exceeds the 50 MB demo limit.")

    ffprobe = shutil.which("ffprobe")
    ffmpeg = shutil.which("ffmpeg")
    if not ffprobe:
        return {
            "status": "mocked",
            "mode": "metadata-only",
            "message": "ffprobe is not installed; the service did not inspect or transcode this upload.",
            "durationSec": 0,
            "metadata": {"fileName": Path(filename).name, "sizeBytes": len(data), "contentType": content_type},
            "thumbnailDataUrl": None,
            "renditions": [],
        }

    with TemporaryDirectory(prefix="streamsphere-") as temp:
        source = Path(temp) / Path(filename).name
        source.write_bytes(data)
        probe = subprocess.run(
            [
                ffprobe, "-v", "error", "-show_entries",
                "format=duration:stream=codec_type,width,height,codec_name",
                "-of", "json", str(source),
            ],
            capture_output=True, text=True, timeout=20, check=False,
        )
        if probe.returncode != 0:
            raise ValueError("ffprobe could not read the uploaded media.")
        parsed = json.loads(probe.stdout or "{}")
        streams = parsed.get("streams") or []
        video = next((item for item in streams if item.get("codec_type") == "video"), {})
        duration = float((parsed.get("format") or {}).get("duration") or 0)
        thumbnail_data_url = None
        mode = "ffprobe-only"
        if ffmpeg:
            target = Path(temp) / "thumbnail.jpg"
            thumb = subprocess.run(
                [ffmpeg, "-y", "-ss", "1", "-i", str(source), "-frames:v", "1", "-vf", "scale=480:-2", str(target)],
                capture_output=True, timeout=30, check=False,
            )
            if thumb.returncode == 0 and target.exists():
                thumbnail_data_url = "data:image/jpeg;base64," + base64.b64encode(target.read_bytes()).decode("ascii")
                mode = "ffprobe-thumbnail"
        return {
            "status": "processed",
            "mode": mode,
            "message": "Media metadata was inspected. The original upload remains the playable source; HLS transcoding is not implemented in this prototype.",
            "durationSec": max(0, round(duration)),
            "metadata": {
                "fileName": Path(filename).name,
                "sizeBytes": len(data),
                "contentType": content_type,
                "videoCodec": video.get("codec_name"),
                "width": video.get("width"),
                "height": video.get("height"),
            },
            "thumbnailDataUrl": thumbnail_data_url,
            "renditions": [{"format": "source", "note": "Original uploaded media"}],
        }


def rank_items(contents: list[dict[str, Any]], progress: list[dict[str, Any]], limit: int = 12) -> list[dict[str, Any]]:
    watched = {item.get("contentId") for item in progress}
    categories: dict[str, int] = {}
    content_by_id = {item.get("id"): item for item in contents}
    for entry in progress:
        content = content_by_id.get(entry.get("contentId"))
        if content:
            category = str(content.get("category") or "Other")
            categories[category] = categories.get(category, 0) + 1
    total = max(1, sum(categories.values()))
    candidates = []
    for item in contents:
        if item.get("status") != "published" or item.get("id") in watched:
            continue
        category = str(item.get("category") or "Other")
        score = (2 if item.get("featured") else 0) + 5 * categories.get(category, 0) / total
        score += 0.25 if item.get("tier") == "free" else 0
        result = dict(item)
        result["recommendationScore"] = round(score, 4)
        result["recommendationReason"] = f"Because you watch {category}" if categories else "Popular starter pick"
        candidates.append(result)
    candidates.sort(key=lambda item: (-item["recommendationScore"], str(item.get("title") or "")))
    return candidates[: max(1, min(30, limit))]
