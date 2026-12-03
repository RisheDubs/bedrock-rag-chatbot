# DocuChat: chat with your documents on AWS Bedrock

A production-style **RAG (retrieval-augmented generation) chatbot**. Upload PDFs, Markdown or text files, then ask questions in plain English. Answers come **only** from your documents, stream in token by token, and every fact carries a **numbered citation** you can click to see the source passage.

Built with **FastAPI**, **Amazon Bedrock** (Claude for answers, Titan Embeddings V2 for search), **PostgreSQL + pgvector**, **Docker**, **Terraform** and **GitHub Actions with OIDC**.

![DocuChat landing page: a particle stream behind a glass window showing the retrieval flow](docs/screenshot-landing.jpg)

![The chat: an answer with a numbered citation and the source passages](docs/screenshot-chat.jpg)

> **Live demo:** *add your CloudFront URL here after deploying*  
> The sample knowledge base is a fictional bike shop, Acme Cycles: returns, warranty, shipping, e-bike battery care and service plans.

## Features

- **Hybrid search.** pgvector cosine search (HNSW index) plus PostgreSQL full-text search, merged with **Reciprocal Rank Fusion**. Meaning-based questions and exact terms (prices, plan names, product codes) both work.
- **Grounded, cited answers.** Claude answers only from the retrieved sources and cites each fact as `[n]`. When the documents don't cover a question, it says so instead of guessing. When nothing relevant is retrieved, no model call is made at all.
- **Landing page + chat app.** `/` is an animated product page: a WebGL particle stream (three.js + bloom) laid out along the whole page, spring-physics motion, smooth scroll, live status from the API. `/chat` is the app: answers stream over Server-Sent Events with clickable citations, source cards and follow-up memory. Plain HTML/CSS/JS, no build step, responsive down to phones, and it respects reduced-motion settings.
- **Document management.** Upload PDF/MD/TXT through the UI or API (admin key), SHA-256 de-duplication, delete, and a bulk upload script.
- **Evaluations.** 25-question eval set with hit@k, MRR, answer checks, citation checks, abstention checks and an optional LLM-as-judge. Runs offline in CI on every push.
- **Production AWS setup in Terraform.** CloudFront → ALB → ECS Fargate → RDS, Secrets Manager, CloudWatch alarms and token metrics, automatic rollback on failed deploys, and a GitHub Actions OIDC deploy role (no AWS keys in GitHub).
- **Runs anywhere.** An offline mode (deterministic embeddings plus an extractive stand-in for the LLM, in-memory store) needs no AWS account, so tests, CI and the local demo are free.

## Architecture

```mermaid
flowchart LR
    user([Browser]) -->|HTTPS| cf[CloudFront]
    cf -->|secret header| alb[ALB]
    alb --> ecs[ECS Fargate<br/>FastAPI]
    ecs --> rds[(RDS PostgreSQL<br/>+ pgvector)]
    ecs --> claude[Bedrock<br/>Claude]
    ecs --> titan[Bedrock<br/>Titan Embeddings]
    ecs -.-> sm[Secrets Manager]
    ecs -.-> cw[CloudWatch]
    gh[GitHub Actions] -->|OIDC| ecr[ECR] --> ecs
```

More detail, including request and ingestion flows: [docs/architecture.md](docs/architecture.md). Design decisions: [pgvector vs Bedrock Knowledge Bases](docs/adr/0001-pgvector-over-bedrock-knowledge-bases.md), [ECS Fargate vs Lambda](docs/adr/0002-ecs-fargate-over-lambda.md).

## Quick start (local, no AWS needed)

Requires Python 3.12.

```bash
python -m venv .venv
.venv/Scripts/activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python scripts/dev_server.py    # http://localhost:8010, sample docs pre-loaded
```

The local admin key for uploads is `change-me-local-admin-key`.

### With real Bedrock models

You need AWS credentials (`aws configure` or `aws sso login`) and access to the chat and embedding models in your region.

```bash
cp .env.example .env            # then set LLM_PROVIDER=bedrock
python scripts/dev_server.py
```

### With PostgreSQL + pgvector (Docker)

```bash
docker compose up --build                        # offline models, real pgvector
LLM_PROVIDER=bedrock docker compose up --build   # Bedrock, using your ~/.aws profile
python scripts/ingest.py sample_docs --url http://localhost:8000 --admin-key change-me-local-admin-key
```

## Tests and evals

```bash
pytest                                              # 32 tests; pgvector tests need TEST_DATABASE_URL
python -m evals.run_evals                           # offline: measures retrieval
LLM_PROVIDER=bedrock python -m evals.run_evals --judge   # real models + LLM judge (costs a little)
```

Offline results on the sample set (the fake model only measures retrieval; answer quality needs Bedrock):

| Metric | Offline (fake models) | Bedrock |
|---|---|---|
| hit@5 (right document retrieved) | 100% | *run it* |
| MRR | 0.955 | *run it* |
| Answer contains the expected fact | n/a | *run it* |
| Correctly says "I don't know" | n/a | *run it* |

## Deploy to AWS

Full step-by-step guide: [docs/PROJECT_NOTES.md → Deploying](docs/PROJECT_NOTES.md#7-deploying-to-aws). In short:

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # set github_repository
terraform init
terraform apply -var desired_count=0           # 1. all infrastructure, app scaled to zero
terraform output github_actions_variables      # 2. add these as GitHub repository variables
#                                                3. run the Deploy workflow once (builds + pushes the image)
terraform apply                                # 4. start the app
terraform output app_url
```

No local Docker needed: GitHub Actions builds the image. After that, every push to `main` that passes CI deploys automatically.

**Cost:** roughly US$70–90/month while running (ALB, Fargate, RDS, public IPv4), plus Bedrock tokens. Set `desired_count = 0` between demos, or `terraform destroy`. See the notes for the breakdown.

## API

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/api/chat` | rate-limited | Question → JSON answer with sources and citations |
| `POST` | `/api/chat/stream` | rate-limited | Same, streamed as SSE: `sources`, `delta`…, `done` |
| `GET` | `/api/documents` | — | List indexed documents |
| `POST` | `/api/documents` | `X-Admin-Key` | Upload and index a PDF/MD/TXT file |
| `DELETE` | `/api/documents/{id}` | `X-Admin-Key` | Remove a document and its chunks |
| `GET` | `/health`, `/ready` | — | Liveness; readiness (checks the database) |

Interactive docs at `/docs`.

## Project structure

```
app/                FastAPI app, RAG pipeline, providers (Bedrock / offline), stores (pgvector / memory)
app/static/         index.html (landing), chat.html (app), site/ (engine, stream, styles), assets/
evals/              eval dataset and runner
infra/terraform/    AWS infrastructure
scripts/            dev server, bulk ingest
tests/              unit, API, provider and pgvector integration tests
docs/               architecture, ADRs, project notes
```

## Credits

The visual design is adapted from the **Relay** template by [GetLayers](https://www.getlayers.ai/) (public domain, Unlicense): its design tokens, motion system, particle-stream shaders and image assets. The content, the chat app and the backend are this project's own.

## License

MIT
