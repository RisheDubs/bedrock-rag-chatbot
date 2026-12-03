from app.providers.fake import FakeEmbedder
from app.retrieval import HybridRetriever, rrf_fuse
from app.store import Chunk
from app.store.memory import MemoryStore


def _chunk(i: int) -> Chunk:
    return Chunk(id=str(i), document_id="d", document_title="Doc", chunk_index=i, content=f"c{i}")


def test_rrf_rewards_agreement_between_retrievers():
    a, b, c = _chunk(1), _chunk(2), _chunk(3)
    fused = rrf_fuse({"vector": [(a, 0.9), (b, 0.8)], "keyword": [(b, 5.0), (c, 4.0)]})
    assert [s.chunk.id for s in fused] == ["2", "1", "3"]  # b appears in both lists
    assert fused[0].signals == {"vector": 2, "keyword": 1}
    assert fused[0].similarity == 0.8


def test_rrf_empty():
    assert rrf_fuse({"vector": [], "keyword": []}) == []


def _store_with(texts: dict[str, str]) -> tuple[MemoryStore, FakeEmbedder]:
    store, embedder = MemoryStore(), FakeEmbedder(256)
    for title, text in texts.items():
        store.add_document(title, f"{title}.md", title, [text], embedder.embed([text]))
    return store, embedder


def test_hybrid_retriever_finds_relevant_document():
    store, embedder = _store_with(
        {
            "Shipping": "Standard shipping is free on orders over $150.",
            "Battery": "Store the battery at about 60% charge over winter.",
        }
    )
    hits = HybridRetriever(store, embedder, top_k=1).retrieve("How should I store the battery?")
    assert hits[0].chunk.document_title == "Battery"


def test_unrelated_vector_only_hits_are_filtered():
    store, embedder = _store_with({"Shipping": "Standard shipping is free on orders over $150."})
    retriever = HybridRetriever(store, embedder, min_similarity=0.5)
    assert retriever.retrieve("quantum chromodynamics lecture") == []


def test_memory_store_delete():
    store, _ = _store_with({"A": "alpha"})
    doc = store.list_documents()[0]
    assert store.delete_document(doc.id)
    assert store.list_documents() == []
    assert store.keyword_search("alpha", 5) == []
    assert not store.delete_document(doc.id)
