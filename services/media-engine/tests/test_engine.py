from app.engine import inspect_and_thumbnail, rank_items


def test_media_engine_explicitly_labels_missing_ffprobe(monkeypatch):
    monkeypatch.setattr("app.engine.shutil.which", lambda name: None)
    result = inspect_and_thumbnail(b"sample-media", "sample.mp4", "video/mp4")
    assert result["status"] == "mocked"
    assert result["mode"] == "metadata-only"
    assert "did not inspect or transcode" in result["message"]


def test_media_engine_rejects_invalid_media_type():
    try:
        inspect_and_thumbnail(b"data", "sample.txt", "text/plain")
    except ValueError as exc:
        assert "MP4 and WebM" in str(exc)
    else:
        raise AssertionError("invalid media type should be rejected")


def test_recommendation_ranker_has_cold_start_fallback():
    contents = [
        {"id": "a", "title": "Nature 1", "category": "Nature", "status": "published", "tier": "free"},
        {"id": "b", "title": "Science 1", "category": "Science", "status": "published", "tier": "premium", "featured": True},
        {"id": "c", "title": "Draft", "category": "Science", "status": "draft"},
    ]
    assert len(rank_items(contents, [])) == 2
    ranked = rank_items(contents, [{"contentId": "a"}])
    assert ranked[0]["id"] == "b"


def test_recommendation_ranker_excludes_watched_content():
    contents = [{"id": "a", "title": "A", "category": "Nature", "status": "published"}]
    assert rank_items(contents, [{"contentId": "a"}]) == []
