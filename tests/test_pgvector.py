"""Integration tests against a real PostgreSQL + pgvector database.

Skipped unless TEST_DATABASE_URL is set (CI provides one as a service container):
    TEST_DATABASE_URL=postgresql://rag:rag@localhost:5432/rag pytest tests/test_pgvector.py
"""

import os
import uuid

import pytest

from app.providers.fake import FakeEmbedder
from app.retrieval import HybridRetriever

DSN = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DSN, reason="TEST_DATABASE_URL not set")


@pytest.fixture
def store():
    from app.store.pgvector import PgVectorStore

    s = PgVectorStore(DSN, dim=1024)
    s.init()
    with s.pool.connection() as conn:
        conn.execute("TRUNCATE documents CASCADE")
    yield s
    s.close()


def test_add_search_delete(store):
    embedder = FakeEmbedder(1024)
    texts = ["Standard shipping is free on orders over $150.", "Express shipping costs $79."]
    doc = store.add_document(
        "Shipping", "shipping.md", uuid.uuid4().hex, texts, embedder.embed(texts)
    )
    assert store.find_by_hash(doc.content_hash).id == doc.id
    assert [d.title for d in store.list_documents()] == ["Shipping"]

    vec = store.vector_search(embedder.embed(["free shipping"])[0], 2)
    assert len(vec) == 2 and -1.0 <= vec[0][1] <= 1.0
    kw = store.keyword_search("express shipping", 5)
    assert kw[0][0].content == "Express shipping costs $79."

    hits = HybridRetriever(store, embedder, top_k=1).retrieve("How much is express shipping?")
    assert hits[0].chunk.document_title == "Shipping"

    assert store.delete_document(doc.id)
    assert store.list_documents() == []
    assert not store.delete_document("not-a-uuid")
    assert store.healthy()
