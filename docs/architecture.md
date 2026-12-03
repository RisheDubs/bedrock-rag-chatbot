# Architecture

## AWS deployment

```mermaid
flowchart LR
    user([Browser]) -->|HTTPS| cf[CloudFront<br/>HTTPS URL, static cache]
    cf -->|HTTP + secret header<br/>CloudFront prefix list only| alb[Application<br/>Load Balancer]
    alb --> ecs[ECS Fargate task<br/>FastAPI + web UI]

    subgraph VPC
        alb
        ecs
        rds[(RDS PostgreSQL 16<br/>+ pgvector<br/>private subnets)]
    end

    ecs -->|chunks, vectors, full-text| rds
    ecs -->|Claude: Messages API| claude[Amazon Bedrock<br/>Claude]
    ecs -->|InvokeModel| titan[Amazon Bedrock<br/>Titan Embeddings V2]
    ecs -. secrets at start .-> sm[Secrets Manager<br/>DB creds, admin key]
    ecs -. JSON logs .-> cw[CloudWatch Logs<br/>alarms, token metrics]

    gh[GitHub Actions] -->|OIDC, no stored keys| ecr[ECR] --> ecs
```

| Piece | Why it's there |
|---|---|
| **CloudFront** | Free HTTPS URL without buying a domain; caches `/static/*`; the only way in to the ALB. |
| **ALB** | Health checks and rolling deploys. Rejects any request without CloudFront's secret `X-Origin-Verify` header, and its security group only allows CloudFront's managed prefix list. |
| **ECS Fargate** | Runs the container without managing servers. Public subnet + public IP, so it reaches Bedrock and ECR without a NAT gateway (about US$35+/month saved). Inbound is still ALB-only. Deployment circuit breaker rolls back failed releases automatically. |
| **RDS PostgreSQL + pgvector** | One database for documents, chunks, vectors (HNSW index) and full-text search (GIN index). Private subnets, encrypted, reachable only from the app's security group. |
| **Bedrock: Claude** | Answer generation through the Anthropic SDK's `AnthropicBedrockMantle` client. Streams tokens. If the primary model declines a request, the SDK's fallback middleware retries it on the fallback model. |
| **Bedrock: Titan Embeddings V2** | 1024-dimension normalised vectors for chunks and questions. |
| **Secrets Manager** | Database credentials and the admin API key, injected into the task at start. Nothing secret is in the task definition or the image. |
| **CloudWatch** | JSON logs, alarms (5xx, no healthy tasks, p90 latency) and token-usage metrics from log filters. |
| **GitHub Actions OIDC** | CI assumes a role scoped to `main` of one repository: build, push, deploy. No long-lived AWS keys. |

## Request flow: answering a question

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI
    participant T as Titan Embeddings
    participant P as pgvector
    participant C as Claude (Bedrock)

    B->>A: POST /api/chat/stream {question, history}
    A->>T: embed(question)
    A->>P: vector search (cosine, top 20)
    A->>P: keyword search (websearch_to_tsquery, top 20)
    A->>A: Reciprocal Rank Fusion, drop weak vector-only hits, keep top 5
    A-->>B: event: sources
    alt nothing relevant
        A-->>B: "I don't know based on the provided documents." (no LLM call)
    else
        A->>C: system prompt + history + <sources> + question (stream)
        loop tokens
            C-->>A: text delta
            A-->>B: event: delta
        end
        A-->>B: event: done {cited, tokens, latency}
    end
```

## Ingestion flow

```mermaid
flowchart LR
    up[Upload PDF / MD / TXT<br/>X-Admin-Key] --> ext[Extract text<br/>pypdf]
    ext --> hash{SHA-256<br/>already indexed?}
    hash -->|yes| dup[409 Duplicate]
    hash -->|no| chunk[Chunk by heading + paragraph<br/>~1200 chars, 200 overlap<br/>fold tiny sections forward]
    chunk --> emb[Embed title + chunk<br/>Titan V2, 8 in parallel]
    emb --> db[(INSERT documents + chunks<br/>one transaction)]
```

## Code map

```
app/
  main.py          FastAPI app factory, routes, SSE streaming, admin auth, rate limiting
  rag.py           RagService: ingest, retrieve, prompt, answer (sync + stream), citations
  retrieval.py     HybridRetriever + Reciprocal Rank Fusion
  chunking.py      heading/paragraph-aware chunker with overlap
  loaders.py       PDF / Markdown / text extraction
  providers/       bedrock.py (Claude + Titan), fake.py (offline), base.py (interfaces)
  store/           pgvector.py (PostgreSQL), memory.py (NumPy + BM25), base.py (interface)
  static/          single-page chat UI (vanilla JS, streams SSE, clickable citations)
evals/             dataset.jsonl + run_evals.py (hit@k, MRR, answer/citation checks, LLM judge)
infra/terraform/   VPC, RDS, ECS, ALB, CloudFront, IAM, OIDC, alarms
.github/workflows/ ci.yml (lint, tests, pgvector, evals, docker, terraform) + deploy.yml
```
