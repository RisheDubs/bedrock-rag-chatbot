"""Hybrid retrieval: vector search + keyword search, merged with Reciprocal Rank Fusion."""

from .providers import Embedder
from .store import Chunk, ScoredChunk, VectorStore

RRF_K = 60  # standard constant from the RRF paper; dampens the weight of top ranks


def rrf_fuse(
    ranked_lists: dict[str, list[tuple[Chunk, float]]],
    k: int = RRF_K,
) -> list[ScoredChunk]:
    """Merge several best-first result lists into one, scoring by sum(1 / (k + rank))."""
    merged: dict[str, ScoredChunk] = {}
    for name, results in ranked_lists.items():
        for rank, (chunk, raw) in enumerate(results, start=1):
            entry = merged.setdefault(chunk.id, ScoredChunk(chunk=chunk, score=0.0))
            entry.score += 1.0 / (k + rank)
            entry.signals[name] = rank
            if name == "vector":
                entry.similarity = raw
    return sorted(merged.values(), key=lambda s: s.score, reverse=True)


class HybridRetriever:
    def __init__(
        self,
        store: VectorStore,
        embedder: Embedder,
        top_k: int = 5,
        candidates: int = 20,
        min_similarity: float = 0.2,
    ) -> None:
        self.store = store
        self.embedder = embedder
        self.top_k = top_k
        self.candidates = candidates
        self.min_similarity = min_similarity

    def retrieve(self, query: str) -> list[ScoredChunk]:
        embedding = self.embedder.embed([query])[0]
        fused = rrf_fuse(
            {
                "vector": self.store.vector_search(embedding, self.candidates),
                "keyword": self.store.keyword_search(query, self.candidates),
            }
        )
        # A chunk found only by vector search must also be reasonably similar;
        # keyword matches are kept because exact terms (SKUs, names) matter.
        relevant = [
            s
            for s in fused
            if "keyword" in s.signals or (s.similarity or 0.0) >= self.min_similarity
        ]
        return relevant[: self.top_k]
