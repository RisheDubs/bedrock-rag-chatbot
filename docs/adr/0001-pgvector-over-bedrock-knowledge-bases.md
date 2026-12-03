# ADR 0001: pgvector on RDS instead of Bedrock Knowledge Bases

**Status:** accepted

## Context

Bedrock Knowledge Bases is a managed RAG service: it chunks, embeds, stores (in OpenSearch Serverless, Aurora, or others) and retrieves for you. The alternative is to run the pipeline in the app with PostgreSQL + pgvector.

## Decision

Use PostgreSQL + pgvector, with the pipeline in the app.

## Why

- **Cost floor.** OpenSearch Serverless, the default Knowledge Bases store, has a minimum monthly charge that is high for a small business or a demo. A `db.t4g.micro` RDS instance is a fraction of that.
- **Hybrid search.** One SQL database does vector search (HNSW) and full-text search (tsvector) side by side, fused with Reciprocal Rank Fusion. Exact terms such as product codes, plan names and prices are found reliably.
- **Control and testability.** Chunking, ranking and the relevance threshold are plain code with unit tests and evals, not managed settings.
- **Portability.** The same code runs locally (Docker or in memory) and on any PostgreSQL that has pgvector.

## When Knowledge Bases is the better choice

- The client wants no code to maintain, and uses managed connectors (S3, SharePoint, Confluence, web crawler) with automatic sync.
- Very large corpora where a managed vector store's scaling matters more than its cost floor.
- The team already runs OpenSearch.

Retrieval sits behind the `VectorStore` interface, so a Knowledge Bases backend (the `Retrieve` API) can be added as another implementation.
