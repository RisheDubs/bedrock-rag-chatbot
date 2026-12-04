# Project notes: DocuChat (FastAPI + Bedrock RAG chatbot)

Personal notes on what this project is, how every part works, how to run and deploy it, what it costs, and how to talk about it with clients and interviewers.

---

## 1. What it is, in one paragraph

DocuChat lets a business upload its documents (policies, manuals, FAQs) and gives customers or staff a chat window that answers questions **only from those documents**, with numbered citations. It uses **retrieval-augmented generation (RAG)**: find the most relevant passages first, then have Claude write an answer from those passages alone. It runs on AWS with production basics in place: infrastructure as code, CI/CD without stored keys, secrets management, alarms, automatic rollback and evaluations.

**The client pitch:** *"Your support team answers the same questions from the same documents every day. This answers them instantly, 24/7, cites where each answer came from, and says 'I don't know' instead of making things up."*

---

## 2. Status: what's done and what isn't verified yet

| Area | Status |
|---|---|
| App code (FastAPI, RAG pipeline) | ✅ Built and running locally in offline mode |
| Frontend (landing `/` + chat `/chat`) | ✅ Checked in the browser at 1440, 768 and 375 px, with and without reduced motion |
| Unit, API, provider and security tests | ✅ 51 passing locally |
| pgvector integration test | ⚠️ Written; runs in CI (Postgres service container). Not run locally: no Docker or Postgres on this machine |
| Offline evals | ✅ hit@5 = 100%, MRR = 0.955 |
| Bedrock calls (Claude + Titan) | ⚠️ Code paths unit-tested with stubbed AWS clients, **but no real AWS call has been made yet**. First real test: `LLM_PROVIDER=bedrock python -m evals.run_evals` |
| Terraform | ⚠️ Written, **not yet run** (`terraform` isn't installed here). CI runs `fmt -check` and `validate` on every push; the first `plan` will catch anything else |
| GitHub Actions | ⚠️ Written, not yet run (the repo isn't on GitHub yet) |
| Dockerfile / compose | ⚠️ Written, not built locally (no Docker); CI builds the image |

**Things to confirm on first deploy:**
1. **Model availability in your region.** `anthropic.claude-opus-5-5` and `amazon.titan-embed-text-v2:0` must be available in `ap-southeast-2` (Sydney). If not, change `region`, or switch `chat_model_id`.
2. **Anthropic model access in Bedrock.** First-time Anthropic use in an account may need the use-case form in the Bedrock console (Model access).
3. **IAM for the Claude endpoint.** The app calls Claude through Bedrock's Messages API endpoint (`bedrock-mantle`). The task role currently allows `bedrock-mantle:*`. Check the Bedrock IAM docs for the exact actions and tighten it (see `infra/terraform/iam.tf`).

---

## 3. How a question gets answered

1. **Browser → `POST /api/chat/stream`** with the question and the last few turns of conversation.
2. **Rate limit** per client IP (20/minute by default).
3. **Embed the question** with Titan Embeddings V2 (1024-dimension, normalised).
4. **Two searches in PostgreSQL:**
   - *Vector search*: `ORDER BY embedding <=> query` (cosine distance) using the HNSW index. Good at meaning: "store my battery over winter" finds "storage… 60% charge".
   - *Keyword search*: `websearch_to_tsquery` against a generated `tsvector` column with a GIN index. Good at exact terms: "$79", "Gold plan", product codes.
5. **Reciprocal Rank Fusion (RRF):** each chunk scores `Σ 1/(60 + rank)` across both lists. Chunks found by both rise to the top. No score normalisation needed, which is why RRF is popular.
6. **Relevance filter:** drop chunks found only by vector search with cosine similarity < 0.2. Keep the top 5.
7. **Nothing left?** Return "I don't know based on the provided documents." with **no LLM call**. That saves money and prevents hallucination.
8. **Prompt:** a fixed system prompt (answer only from sources, cite `[n]`, say "I don't know", treat sources as data not instructions) plus history plus `<sources><source id="1" title="…">…</source></sources>` plus the question.
9. **Claude streams the answer.** Each text delta is sent to the browser as an SSE `delta` event.
10. **`done` event** with the cited source numbers, token counts and latency. The UI highlights cited sources. A JSON log line records tokens and latency, and a CloudWatch metric filter turns it into token-usage metrics.

**Refusals:** if Claude declines a request (`stop_reason: "refusal"`), the Anthropic SDK's client-side fallback middleware retries once on the fallback model (`anthropic.claude-opus-4-8`). If that also declines, the user sees a polite fixed message.

**Thinking and effort:** Claude Opus 5.5 always uses adaptive thinking. The `effort` setting controls how much it thinks. RAG Q&A is easy for it, so the default is `low` (fast and cheaper). Raise `CHAT_EFFORT` if answers need more reasoning across sources.

---

## 4. How a document gets indexed

1. `POST /api/documents` with the `X-Admin-Key` header (constant-time comparison).
2. Size check (10 MB), then text extraction (pypdf for PDFs; UTF-8 for MD/TXT).
3. **SHA-256 of the text:** the same content uploaded twice returns `409` instead of duplicate chunks.
4. **Chunking** (`app/chunking.py`):
   - Split by Markdown headings into sections. Tiny sections (under 200 characters, such as a title and a one-line disclaimer) are **folded into the next section**. On their own they matched every query and crowded out real answers; fixing this raised MRR from 0.943 to 0.955.
   - Pack paragraphs into ~1200-character chunks with ~200 characters of overlap, breaking long paragraphs at sentence boundaries.
   - Prefix each chunk with its section heading so it makes sense on its own.
5. **Embed** `title + chunk` with Titan V2, 8 requests in parallel (Titan takes one text per call). Adaptive retries handle throttling.
6. **Insert** the document and all chunks in **one transaction**, so a failure never leaves half a document.

---

## 5. Key design decisions (good interview material)

| Decision | Why | Alternative |
|---|---|---|
| pgvector instead of Bedrock Knowledge Bases | Low cost floor, hybrid search in one DB, testable, portable | Knowledge Bases: no code, managed connectors, higher minimum cost ([ADR 0001](adr/0001-pgvector-over-bedrock-knowledge-bases.md)) |
| Hybrid search + RRF | Vector search misses exact terms; keyword search misses paraphrases | Vector-only; or add a reranker model |
| ECS Fargate instead of Lambda | Streaming, connection pooling, no cold starts, same container everywhere ([ADR 0002](adr/0002-ecs-fargate-over-lambda.md)) | Lambda + response streaming + RDS Proxy |
| No NAT gateway | Saves about US$35+/month; tasks get public IPs but accept traffic only from the ALB | Private subnets + VPC endpoints or NAT (stricter, costs more) |
| CloudFront in front of the ALB | Free HTTPS URL, edge caching for static files, ALB locked to CloudFront by prefix list + secret header | Route 53 domain + ACM cert on the ALB |
| Skip the LLM when retrieval finds nothing | Saves cost, and makes hallucination on out-of-scope questions impossible | Always call the model |
| Provider and store interfaces + offline fakes | Tests, CI and evals run free and deterministically, with no AWS account | Mock everything in each test |
| Anthropic SDK Mantle client for Claude on Bedrock | Same Messages API as Anthropic's own API, streaming, typed errors, refusal fallback middleware | boto3 Converse API |
| GitHub OIDC deploy role scoped to `main` | No long-lived AWS keys anywhere | IAM user access keys in GitHub secrets (avoid) |
| ECS deployment circuit breaker | A bad release rolls back by itself | Manual rollback |

---

## 6. Running locally

```powershell
cd C:\Users\RadiumPCs\freelance-github\bedrock-rag-chatbot
.venv\Scripts\activate
python scripts\dev_server.py          # http://localhost:8010, offline mode, sample docs loaded
pytest                                # tests
python -m evals.run_evals             # offline evals
ruff check . ; ruff format --check .  # lint
```

**Try real Bedrock locally** once your AWS CLI is logged in:

```powershell
$env:LLM_PROVIDER = "bedrock"; python scripts\dev_server.py
$env:LLM_PROVIDER = "bedrock"; python -m evals.run_evals --judge
```

Settings live in `app/config.py`. Any of them can be set as environment variables or in `.env` (copy `.env.example`).

---

## 7. Deploying to AWS

You don't need Docker locally: GitHub Actions builds the image.

**Install first:** Terraform 1.10+ (`winget install Hashicorp.Terraform`). The AWS CLI is already installed; log in with `aws configure` or `aws sso login`.

**Step 1: put the code on GitHub.** Create a public repo `bedrock-rag-chatbot` and push. CI runs lint, tests (including pgvector), evals, a Docker build and Terraform validate.

**Step 2: remote state (recommended).** Create an S3 bucket, then copy `backend.tf.example` to `backend.tf` and fill in the bucket name.

**Step 3: create the infrastructure, with the app scaled to zero.**
```powershell
cd infra\terraform
copy terraform.tfvars.example terraform.tfvars   # set github_repository and alarm_email
terraform init
terraform apply -var desired_count=0
```
This takes about 10–15 minutes (RDS and CloudFront are the slow parts).

**Step 4: connect GitHub Actions.** Run `terraform output github_actions_variables`, then add each value as a **repository variable** (GitHub → Settings → Secrets and variables → Actions → Variables): `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `ECR_REPOSITORY`, `ECS_CLUSTER`, `ECS_SERVICE`, `ECS_TASK_FAMILY`, `ECS_CONTAINER_NAME`.

**Step 5: first image.** GitHub → Actions → **Deploy** → Run workflow. It builds and pushes the image and registers a task definition pointing at it.

**Step 6: start the app.**
```powershell
terraform apply          # desired_count goes back to 1
terraform output app_url
```
The first start creates the pgvector extension and tables, and indexes the sample docs (`SEED_DOCS_DIR`).

**Step 7: get the admin key** to upload documents:
```powershell
aws secretsmanager get-secret-value --secret-id docuchat/admin-api-key --query SecretString --output text
```

From then on, **every push to `main` that passes CI deploys automatically**. If the new version fails health checks, ECS rolls back.

**Pause or tear down:**
- `terraform apply -var desired_count=0` stops the app; the database and load balancer keep costing money.
- `terraform destroy` removes everything. The database is deleted without a final snapshot unless `db_deletion_protection = true`.

---

## 8. What it costs

Rough monthly figures in `ap-southeast-2` while running. **Check them with the AWS Pricing Calculator before quoting a client.**

| Item | ~US$/month |
|---|---|
| Application Load Balancer | 18–22 |
| Fargate task (0.5 vCPU, 1 GB) | 20–25 |
| RDS db.t4g.micro + 20 GB gp3 | 20–25 |
| Public IPv4 addresses (ALB ×2, task ×1) | ~11 |
| Secrets Manager, CloudWatch, CloudFront, ECR | 2–6 |
| **Total infrastructure** | **~75–90** |
| Bedrock tokens | per question, see below |

**Bedrock per question:** about 2,000–3,000 input tokens (system prompt + 5 chunks + history) and 100–400 output tokens, plus thinking tokens. Multiply by the Bedrock price for the chat model you choose. The default is Claude Opus 5.5, the most capable option. For a high-volume, cost-sensitive client, you can offer a smaller Claude model by changing `CHAT_MODEL_ID` and re-running the evals to confirm quality holds. Embeddings are a negligible cost.

**Ways to cut cost for a client:** Aurora Serverless v2 with scale-to-zero instead of RDS; Lambda for very low traffic; a smaller chat model; prompt caching for the fixed system prompt on high volume.

---

## 9. Security checklist (what's already in place)

- No AWS keys anywhere: ECS task roles at runtime, GitHub OIDC for deploys (trust limited to `main` of one repo).
- Secrets (DB password, admin key) in Secrets Manager, injected at task start; nothing in the image or task definition.
- Database in private subnets, encrypted, reachable only from the app security group; TLS required (`sslmode=require`).
- ALB reachable only from CloudFront (managed prefix list) **and** only with the secret origin header.
- HTTPS for viewers (CloudFront redirects HTTP).
- Admin endpoints need `X-Admin-Key` with a constant-time comparison; uploads are disabled entirely if no key is configured.
- Input limits: 2,000-character questions, 10 MB uploads, allowed file types only, rate limiting.
- Prompt-injection hygiene: documents are wrapped in `<source>` tags, and the system prompt says to treat them as data, not instructions.
- UI renders model output as text nodes, never as HTML, so no XSS from answers.
- ECR scan on push, immutable image tags, non-root container user.

**For a real client, add:** AWS WAF on CloudFront (rate-based rules, bot control), Cognito or SSO for users, Bedrock Guardrails, private subnets + VPC endpoints, RDS deletion protection + Multi-AZ, a custom domain with ACM.

---

## 10. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `AccessDeniedException` calling Claude | Model access not granted in Bedrock, or IAM actions for `bedrock-mantle` too narrow; check CloudWatch logs |
| `ValidationException` / model not found | Model ID not available in the region: change `region` or `chat_model_id` |
| Tasks keep restarting | `aws logs tail /ecs/docuchat --follow`; usually DB connection settings or secrets |
| 403 "Forbidden" from the ALB URL | Expected: use the CloudFront URL (the ALB only accepts CloudFront traffic) |
| Streaming arrives all at once | Something is buffering: check CloudFront `compress = false` on the default behaviour |
| `terraform apply` fails on the OIDC provider | It already exists in the account: set `create_github_oidc_provider = false` |
| Deploy workflow fails at "Configure AWS credentials" | Repository variables missing, or the workflow didn't run on `main` |

---

## 11. Talking about it

**On Upwork / LinkedIn (short):**
> Built a production-style RAG chatbot on AWS: FastAPI + Amazon Bedrock (Claude, Titan embeddings) + PostgreSQL/pgvector with hybrid search (vector + full-text, Reciprocal Rank Fusion). Answers stream with clickable citations and say "I don't know" when the documents don't cover a question. Terraform for CloudFront, ECS Fargate, RDS, Secrets Manager and CloudWatch alarms; GitHub Actions deploys through OIDC with automatic rollback; an eval suite runs in CI on every push.

**Interview questions to be ready for:**
- *Why hybrid search?* Embeddings capture meaning but blur exact tokens like "$79" or "Gold plan"; full-text catches those. RRF merges ranked lists without needing comparable scores.
- *How do you stop hallucinations?* Retrieval-gated answering (no sources, no call); a strict system prompt with mandatory citations; an explicit "I don't know" path; evals that test abstention on unanswerable questions.
- *How do you know it works?* An eval set: hit@k and MRR for retrieval, phrase checks for answers, citation checks, abstention checks, and an optional LLM judge for groundedness. Run it before and after every change.
- *Chunk size?* ~1200 characters with overlap, aligned to headings and paragraphs. Small enough to be specific, big enough to carry context. Tiny sections are merged because they polluted retrieval (I measured the MRR change).
- *Why not Knowledge Bases?* Cost floor and control; I'd pick it when a client wants managed connectors and no code ownership.
- *How would you scale it?* More Fargate tasks with autoscaling on CPU/requests; RDS read replicas or Aurora; async ingestion with S3 + SQS workers for large uploads; WAF for abuse; caching for repeated questions.
- *Multi-tenant?* Add `tenant_id` to documents/chunks, filter every query by it, and authenticate users (Cognito) so the tenant comes from the token, never from the request body.

---

## 12. What to learn from this project (in order)

1. **pgvector:** HNSW vs IVFFlat indexes, `vector_cosine_ops`, `ef_search` tuning.
2. **PostgreSQL full-text search:** `tsvector`, `websearch_to_tsquery`, `ts_rank_cd`, language configs.
3. **RAG evaluation:** hit@k, MRR, groundedness, LLM-as-judge pitfalls; read the eval runner end to end.
4. **Terraform:** walk through each `.tf` file and explain every resource; run `plan` and read it before every `apply`.
5. **GitHub OIDC with AWS:** read the trust policy and understand the `sub` claim.
6. **ECS deployments:** task definitions, revisions, circuit breaker, health check grace period.
7. **Server-Sent Events:** how `app.js` parses the stream, and why CloudFront compression is off.

---

## 13. Roadmap (good "next features" to discuss or build)

- **Reranking:** retrieve 20, rerank with a Bedrock rerank model, keep 5. Usually the biggest quality win after hybrid search.
- **Query rewriting for follow-ups:** turn "what about carbon ones?" into a standalone question before retrieval.
- **Scanned PDFs:** OCR with Amazon Textract (reuse the experience from the AI Resume Analyzer project).
- **Async ingestion:** upload to S3, SQS queue, worker task; progress shown in the UI.
- **Users and tenants:** Cognito login, per-tenant knowledge bases, usage dashboards.
- **Bedrock Guardrails** for PII redaction and topic filters.
- **Feedback buttons** (👍/👎) stored with the question, sources and answer, so they become new eval cases.
- **Embeddable widget:** a `<script>` tag clients paste into their own website.
- **Private networking:** tasks in private subnets with VPC endpoints, for compliance-heavy clients.

---

## 14. File-by-file reference

| File | What it does |
|---|---|
| `app/config.py` | All settings (pydantic-settings, env vars / `.env`) |
| `app/main.py` | App factory, routes, SSE streaming, admin auth, rate limit, startup seeding |
| `app/rag.py` | `RagService`: ingest, retrieve, build prompt, answer (sync + stream), citations, logging |
| `app/retrieval.py` | `HybridRetriever` and `rrf_fuse` |
| `app/chunking.py` | Heading/paragraph-aware chunker with overlap and short-section folding |
| `app/loaders.py` | Text extraction for PDF/MD/TXT |
| `app/providers/bedrock.py` | Claude via `AnthropicBedrockMantle` (streaming, refusal fallback, typed errors) and Titan embeddings via boto3 |
| `app/providers/fake.py` | Offline embeddings (hashed bag of words) and an extractive stand-in for the LLM |
| `app/store/pgvector.py` | Schema, HNSW + GIN indexes, connection pool, vector and keyword search |
| `app/store/memory.py` | NumPy cosine + BM25, for tests and the local demo |
| `app/observability.py` | JSON log formatter |
| `app/ratelimit.py` | Per-IP sliding-window limiter |
| `app/static/index.html` | Landing page markup (`/`) |
| `app/static/chat.html` | Chat app markup (`/chat`) |
| `app/static/site/engine.js` | Springs, ticker, "seen" rules, reveals, Lenis scroll, buttons, cursor, nav, scroll hand-offs |
| `app/static/site/stream.js` | The WebGL particle stream (three.js + bloom), anchored to the page's sections |
| `app/static/site/landing.js` | Preloader and every landing section's motion |
| `app/static/site/chat.js` | Chat logic: SSE streaming, citations, document management |
| `app/static/site/*.css` | `base.css` tokens + components, `landing.css`, `chat.css` |
| `app/static/assets/` | Images from the Relay template (public domain) |
| `evals/run_evals.py` | Eval runner and metrics; `evals/dataset.jsonl` holds the cases |
| `scripts/dev_server.py` | Local server with demo defaults |
| `scripts/ingest.py` | Bulk upload a folder to any running instance |
| `infra/terraform/*.tf` | `network`, `database`, `app` (ECR/ECS/ALB), `cdn`, `iam`, `github_oidc`, `monitoring`, `outputs` |
| `.github/workflows/ci.yml` | Lint, tests with pgvector, evals, Docker build, Terraform validate |
| `.github/workflows/deploy.yml` | OIDC → build → push → render task definition → deploy with rollback |

---

## 15. The frontend

Two pages, plain HTML/CSS/JS served by FastAPI. There is no build step and no Node.

- **`/` (landing):** an animated product page in the style of the **Relay** template by GetLayers (public domain). It keeps Relay's look and motion: black and lime, a page-long WebGL particle stream, glass cards, spring physics, a preloader that folds into the logo. Every word and number is DocuChat's own. The stats come from the real eval runner and test suite, and nothing is made up.
- **`/chat` (the app):** the working chatbot in the same design language. The footer's "Ask a question" box sends you here with `?q=`, and the question is asked straight away.

**How the motion works** (`app/static/site/engine.js`):
- Every animation is a **spring**, integrated like react-spring: tension/friction, 1 ms sub-steps. `SPRING = {280, 32}` handles rises and `SOFT = {120, 26}` handles fades and blurs, with a 70 ms stagger.
- One shared `requestAnimationFrame` **ticker** drives every spring, scroll effect and the WebGL render.
- **"Seen" rule:** an entrance plays once, the first time its element crosses an IntersectionObserver line 5% below the viewport. Loops (cards, gauges, the hub) start at −12% and rewind when fully off screen.
- In the markup, `data-m="rise|fade|focus|title|type|draw|pop"` plus `data-d="delay"` declare an entrance. A `data-stage` container makes its children play relative to *its* seen moment.

**The particle stream** (`stream.js`) is a port of Relay's scene:
- 36,000 points and 44 filament strands, drawn on one fixed canvas with `mix-blend-mode: screen` and an UnrealBloom pass.
- The path is a Catmull-Rom curve through waypoints anchored to the sections (`HERO`/`TAIL` in the file), baked into a float texture. The shaders map it through the scroll every frame.
- If you rename a section id, update `TAIL`.

**Accessibility and performance:**
- With *reduced motion* set in the OS, every spring jumps to its end, there's no preloader, and the stream draws one still frame.
- Add `?motion` to the URL to force full motion while testing.
- Phones and narrow screens draw 45% of the particles at a lower pixel ratio.
- Crawlers get the page without WebGL.

**Caching:** JS, CSS and HTML are sent with `Cache-Control: no-cache` (always revalidated), so a deploy never leaves a visitor on half-old code. Images under `/static/assets/` cache for a day.

**Changing the content:** the copy is in `index.html`. The section-specific data (the hero feed, deploy setups, map dots) is at the top of each function in `landing.js`.
