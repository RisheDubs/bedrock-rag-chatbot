import json

from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.fake import FakeChatModel, FakeEmbedder
from app.store.memory import MemoryStore
from tests.conftest import ADMIN_KEY


def _sse_events(text: str) -> list[tuple[str, dict]]:
    events = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.splitlines())
        events.append((lines["event"], json.loads(lines["data"])))
    return events


def test_health_and_ready(client):
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/ready").status_code == 200


def test_pages_are_served(client):
    landing = client.get("/")
    assert landing.status_code == 200
    assert "DocuChat" in landing.text and 'href="/chat"' in landing.text
    chat = client.get("/chat")
    assert chat.status_code == 200
    assert 'id="composer"' in chat.text
    for asset in (
        "/static/site/engine.js",
        "/static/site/base.css",
        "/static/assets/nav/nav-logo-mark.svg",
    ):
        assert client.get(asset).status_code == 200, asset


def test_upload_requires_admin_key(client):
    files = {"file": ("a.md", b"# A\nhello there", "text/markdown")}
    assert client.post("/api/documents", files=files).status_code == 401
    bad = client.post("/api/documents", files=files, headers={"X-Admin-Key": "wrong"})
    assert bad.status_code == 401


def test_upload_rejects_unsupported_and_duplicates(client):
    headers = {"X-Admin-Key": ADMIN_KEY}
    exe = client.post("/api/documents", files={"file": ("x.exe", b"MZ", "x")}, headers=headers)
    assert exe.status_code == 415
    files = {"file": ("a.md", b"# A\nhello there", "text/markdown")}
    assert client.post("/api/documents", files=files, headers=headers).status_code == 201
    assert client.post("/api/documents", files=files, headers=headers).status_code == 409


def test_uploads_disabled_without_admin_key(settings):
    settings.admin_api_key = None
    app = create_app(settings, MemoryStore(), FakeEmbedder(), FakeChatModel())
    with TestClient(app) as c:
        assert c.get("/api/config").json()["uploads_enabled"] is False
        res = c.post("/api/documents", files={"file": ("a.md", b"hi", "text/markdown")})
        assert res.status_code == 503


def test_list_and_delete_documents(loaded_client):
    docs = loaded_client.get("/api/documents").json()
    assert len(docs) == 5
    doc_id = docs[0]["id"]
    assert loaded_client.delete(f"/api/documents/{doc_id}").status_code == 401
    headers = {"X-Admin-Key": ADMIN_KEY}
    assert loaded_client.delete(f"/api/documents/{doc_id}", headers=headers).status_code == 204
    assert loaded_client.delete(f"/api/documents/{doc_id}", headers=headers).status_code == 404
    assert len(loaded_client.get("/api/documents").json()) == 4


def test_chat_returns_cited_answer(loaded_client):
    res = loaded_client.post("/api/chat", json={"question": "How long do I have to return a bike?"})
    assert res.status_code == 200
    body = res.json()
    assert "30 days" in body["answer"]
    assert body["cited"]
    cited = [s for s in body["sources"] if s["n"] in body["cited"]]
    assert cited[0]["title"] == "Returns And Refunds"


def test_chat_stream_events(loaded_client):
    res = loaded_client.post(
        "/api/chat/stream", json={"question": "When is standard shipping free?"}
    )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    events = _sse_events(res.text)
    kinds = [k for k, _ in events]
    assert kinds[0] == "sources" and kinds[-1] == "done" and "delta" in kinds
    text = "".join(d["text"] for k, d in events if k == "delta")
    assert "$150" in text


def test_chat_validation(loaded_client):
    assert loaded_client.post("/api/chat", json={"question": ""}).status_code == 422
    long_q = {"question": "x" * 5000}
    assert loaded_client.post("/api/chat", json=long_q).status_code == 422


def test_rate_limit(settings):
    settings.rate_limit_per_minute = 2
    app = create_app(settings, MemoryStore(), FakeEmbedder(), FakeChatModel())
    with TestClient(app) as c:
        codes = [c.post("/api/chat", json={"question": "hi"}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
