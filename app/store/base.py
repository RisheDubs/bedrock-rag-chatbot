"""Storage interface shared by the in-memory and pgvector stores."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Protocol


@dataclass
class Document:
    id: str
    title: str
    source: str
    content_hash: str
    chunk_count: int
    created_at: datetime


@dataclass
class Chunk:
    id: str
    document_id: str
    document_title: str
    chunk_index: int
    content: str


@dataclass
class ScoredChunk:
    chunk: Chunk
    score: float
    similarity: float | None = None
    signals: dict[str, int] = field(default_factory=dict)  # retriever name -> rank (1-based)


class VectorStore(Protocol):
    def init(self) -> None: ...

    def find_by_hash(self, content_hash: str) -> Document | None: ...

    def add_document(
        self,
        title: str,
        source: str,
        content_hash: str,
        chunks: list[str],
        embeddings: list[list[float]],
    ) -> Document: ...

    def list_documents(self) -> list[Document]: ...

    def delete_document(self, document_id: str) -> bool: ...

    def vector_search(self, embedding: list[float], k: int) -> list[tuple[Chunk, float]]:
        """Nearest chunks by cosine similarity, best first: (chunk, similarity)."""
        ...

    def keyword_search(self, query: str, k: int) -> list[tuple[Chunk, float]]:
        """Full-text matches, best first: (chunk, relevance)."""
        ...

    def healthy(self) -> bool: ...
