"""PostgreSQL + pgvector store with an HNSW index and full-text search."""

import logging
import uuid

import numpy as np
import psycopg
from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .base import Chunk, Document

log = logging.getLogger(__name__)

_SCHEMA = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title        text NOT NULL,
    source       text NOT NULL,
    content_hash text NOT NULL UNIQUE,
    chunk_count  integer NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chunks (
    id          bigserial PRIMARY KEY,
    document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index integer NOT NULL,
    content     text NOT NULL,
    embedding   vector({dim}) NOT NULL,
    tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw
    ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS chunks_tsv_gin ON chunks USING gin (tsv);
CREATE INDEX IF NOT EXISTS chunks_document_id ON chunks (document_id);
"""

_CHUNK_COLUMNS = "c.id, c.document_id, d.title, c.chunk_index, c.content"


def _chunk(row) -> Chunk:
    return Chunk(
        id=str(row["id"]),
        document_id=str(row["document_id"]),
        document_title=row["title"],
        chunk_index=row["chunk_index"],
        content=row["content"],
    )


def _document(row) -> Document:
    return Document(
        id=str(row["id"]),
        title=row["title"],
        source=row["source"],
        content_hash=row["content_hash"],
        chunk_count=row["chunk_count"],
        created_at=row["created_at"],
    )


class PgVectorStore:
    def __init__(self, dsn: str, dim: int, min_size: int = 1, max_size: int = 10) -> None:
        self.dim = dim
        self._dsn = dsn
        self._pool: ConnectionPool | None = None
        self._min, self._max = min_size, max_size

    def init(self) -> None:
        # Create the extension before the pool registers the vector type on each connection.
        with psycopg.connect(self._dsn, autocommit=True) as conn:
            conn.execute(_SCHEMA.format(dim=int(self.dim)))
        self._pool = ConnectionPool(
            self._dsn,
            min_size=self._min,
            max_size=self._max,
            kwargs={"row_factory": dict_row},
            configure=register_vector,
            open=True,
        )
        log.info("pgvector store ready")

    @property
    def pool(self) -> ConnectionPool:
        if self._pool is None:
            raise RuntimeError("PgVectorStore.init() was not called")
        return self._pool

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()

    def healthy(self) -> bool:
        try:
            with self.pool.connection() as conn:
                conn.execute("SELECT 1")
            return True
        except Exception:
            log.exception("database health check failed")
            return False

    def find_by_hash(self, content_hash: str) -> Document | None:
        with self.pool.connection() as conn:
            row = conn.execute(
                "SELECT * FROM documents WHERE content_hash = %s", (content_hash,)
            ).fetchone()
        return _document(row) if row else None

    def add_document(self, title, source, content_hash, chunks, embeddings) -> Document:
        with self.pool.connection() as conn, conn.transaction():
            row = conn.execute(
                "INSERT INTO documents (title, source, content_hash, chunk_count) "
                "VALUES (%s, %s, %s, %s) RETURNING *",
                (title, source, content_hash, len(chunks)),
            ).fetchone()
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO chunks (document_id, chunk_index, content, embedding) "
                    "VALUES (%s, %s, %s, %s)",
                    [
                        (row["id"], i, text, np.asarray(emb, dtype=np.float32))
                        for i, (text, emb) in enumerate(zip(chunks, embeddings, strict=True))
                    ],
                )
        return _document(row)

    def list_documents(self) -> list[Document]:
        with self.pool.connection() as conn:
            rows = conn.execute("SELECT * FROM documents ORDER BY created_at DESC").fetchall()
        return [_document(r) for r in rows]

    def delete_document(self, document_id: str) -> bool:
        try:
            doc_id = uuid.UUID(document_id)
        except ValueError:
            return False
        with self.pool.connection() as conn:
            cur = conn.execute("DELETE FROM documents WHERE id = %s", (doc_id,))
            return cur.rowcount > 0

    def vector_search(self, embedding, k):
        query = np.asarray(embedding, dtype=np.float32)
        with self.pool.connection() as conn:
            rows = conn.execute(
                f"SELECT {_CHUNK_COLUMNS}, 1 - (c.embedding <=> %(q)s) AS similarity "
                "FROM chunks c JOIN documents d ON d.id = c.document_id "
                "ORDER BY c.embedding <=> %(q)s LIMIT %(k)s",
                {"q": query, "k": k},
            ).fetchall()
        return [(_chunk(r), float(r["similarity"])) for r in rows]

    def keyword_search(self, query, k):
        with self.pool.connection() as conn:
            rows = conn.execute(
                f"SELECT {_CHUNK_COLUMNS}, ts_rank_cd(c.tsv, q) AS rank "
                "FROM chunks c JOIN documents d ON d.id = c.document_id, "
                "     websearch_to_tsquery('english', %(text)s) q "
                "WHERE c.tsv @@ q ORDER BY rank DESC LIMIT %(k)s",
                {"text": query, "k": k},
            ).fetchall()
        return [(_chunk(r), float(r["rank"])) for r in rows]
