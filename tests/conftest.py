from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.providers.fake import FakeChatModel, FakeEmbedder
from app.store.memory import MemoryStore

SAMPLE_DOCS = Path(__file__).resolve().parent.parent / "sample_docs"
ADMIN_KEY = "test-admin-key"


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        llm_provider="fake",
        vector_store="memory",
        admin_api_key=ADMIN_KEY,
        rate_limit_per_minute=1000,
        log_level="WARNING",
    )


@pytest.fixture
def client(settings) -> TestClient:
    app = create_app(settings, MemoryStore(), FakeEmbedder(settings.embed_dim), FakeChatModel())
    with TestClient(app) as c:
        yield c


@pytest.fixture
def loaded_client(client) -> TestClient:
    for path in sorted(SAMPLE_DOCS.glob("*.md")):
        res = client.post(
            "/api/documents",
            files={"file": (path.name, path.read_bytes(), "text/markdown")},
            headers={"X-Admin-Key": ADMIN_KEY},
        )
        assert res.status_code == 201, res.text
    return client
