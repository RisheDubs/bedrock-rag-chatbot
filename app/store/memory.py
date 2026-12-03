"""In-memory store: NumPy cosine search + BM25 keyword search. For tests and local demos."""

import math
import re
import threading
import uuid
from collections import Counter
from datetime import UTC, datetime

import numpy as np

from .base import Chunk, Document

_TOKEN = re.compile(r"[a-z0-9]+")
_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does", "for", "from",
    "how", "i", "if", "in", "is", "it", "my", "of", "on", "or", "the", "to", "what",
    "when", "where", "which", "who", "with", "you", "your",
}  # fmt: skip


def tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in _STOPWORDS]


class MemoryStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._documents: dict[str, Document] = {}
        self._chunks: list[Chunk] = []
        self._vectors: list[np.ndarray] = []
        self._tokens: list[Counter] = []

    def init(self) -> None:
        pass

    def healthy(self) -> bool:
        return True

    def find_by_hash(self, content_hash: str) -> Document | None:
        return next((d for d in self._documents.values() if d.content_hash == content_hash), None)

    def add_document(self, title, source, content_hash, chunks, embeddings) -> Document:
        doc = Document(
            id=str(uuid.uuid4()),
            title=title,
            source=source,
            content_hash=content_hash,
            chunk_count=len(chunks),
            created_at=datetime.now(UTC),
        )
        with self._lock:
            self._documents[doc.id] = doc
            for i, (text, emb) in enumerate(zip(chunks, embeddings, strict=True)):
                vec = np.asarray(emb, dtype=np.float32)
                norm = np.linalg.norm(vec)
                self._chunks.append(Chunk(f"{doc.id}:{i}", doc.id, title, i, text))
                self._vectors.append(vec / norm if norm else vec)
                self._tokens.append(Counter(tokenize(text)))
        return doc

    def list_documents(self) -> list[Document]:
        return sorted(self._documents.values(), key=lambda d: d.created_at, reverse=True)

    def delete_document(self, document_id: str) -> bool:
        with self._lock:
            if self._documents.pop(document_id, None) is None:
                return False
            keep = [i for i, c in enumerate(self._chunks) if c.document_id != document_id]
            self._chunks = [self._chunks[i] for i in keep]
            self._vectors = [self._vectors[i] for i in keep]
            self._tokens = [self._tokens[i] for i in keep]
        return True

    def vector_search(self, embedding, k):
        if not self._chunks:
            return []
        q = np.asarray(embedding, dtype=np.float32)
        q = q / (np.linalg.norm(q) or 1.0)
        sims = np.stack(self._vectors) @ q
        order = np.argsort(-sims)[:k]
        return [(self._chunks[i], float(sims[i])) for i in order]

    def keyword_search(self, query, k):
        """BM25 over chunk tokens (k1=1.5, b=0.75)."""
        terms = set(tokenize(query))
        if not terms or not self._chunks:
            return []
        n = len(self._chunks)
        avg_len = sum(sum(t.values()) for t in self._tokens) / n
        scores = []
        for idx, counts in enumerate(self._tokens):
            length = sum(counts.values())
            score = 0.0
            for term in terms:
                tf = counts.get(term, 0)
                if not tf:
                    continue
                df = sum(1 for c in self._tokens if term in c)
                idf = math.log(1 + (n - df + 0.5) / (df + 0.5))
                score += idf * tf * 2.5 / (tf + 1.5 * (0.25 + 0.75 * length / avg_len))
            if score > 0:
                scores.append((score, idx))
        scores.sort(reverse=True)
        return [(self._chunks[i], s) for s, i in scores[:k]]
