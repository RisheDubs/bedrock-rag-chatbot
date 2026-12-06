# DocuChat: chat with your documents on AWS Bedrock

I built DocuChat because "add an AI chatbot that answers from our documents" is one of the most common things businesses ask for, and most demos I'd seen skipped the hard parts: making the answers trustworthy, measuring them, and running the thing safely in the cloud.

You upload PDFs, Markdown or text files and ask questions in plain English. The answer streams in word by word, every fact has a numbered citation you can click to see the exact passage it came from, and when the documents don't cover something, it says so instead of making it up.

Under the hood it's FastAPI, Amazon Bedrock (Claude writes the answers, Titan handles the embeddings), PostgreSQL with pgvector, Docker, Terraform and GitHub Actions.


![The DocuChat landing page: a particle stream behind a glass window showing how a question flows through retrieval](docs/screenshot-landing.jpg)

![The chat: an answer with a numbered citation and the source passages underneath](docs/screenshot-chat.jpg)

> **Live demo:** *coming soon, once it's deployed.*
> The sample knowledge base is a made-up bike shop, Acme Cycles, with policies on returns, warranty, shipping, e-bike batteries and service plans. Try asking it something it shouldn't know, like who the CEO is.

## What I built, and why it works the way it does

**Two searches instead of one.** Vector search is great at meaning ("how do I store my battery over winter" finds a passage about "storage at 60% charge"), but it's surprisingly bad at exact things like "$79" or "Gold plan". So every question runs a vector search with pgvector *and* a keyword search with Postgres full-text search, and I merge the two lists with Reciprocal Rank Fusion. Passages that both searches agree on rise to the top.

**No sources, no answer.** If nothing relevant comes back from the search, I don't call Claude at all. It just says "I don't know based on the provided documents." That one rule saves money and makes it impossible for the bot to invent an answer to an off-topic question.

**Citations you can check.** Claude has to cite every fact as `[1]`, `[2]` and so on, and I check those numbers against the passages I actually sent, so a citation can never point at something that isn't there.

**I measure it instead of eyeballing it.** I wrote a 25-question eval set that covers every sample document, plus three questions it should refuse. It reports whether the right document was retrieved (hit@5), how high it ranked (MRR), whether the answer contains the expected fact and whether it cited the right source. It runs in CI on every push, so a change that makes retrieval worse fails the build.

The eval caught a real bug early on. Each document starts with a title and a one-line note, and those tiny sections were becoming their own chunks that matched almost every question and pushed the real answers down. I changed the chunker to fold tiny sections into the next one, and MRR went from 0.943 to 0.955.

**A front end that doesn't look like a template.** `/` is an animated landing page with a WebGL particle stream that runs down the whole page, and `/chat` is the actual app. Both are plain HTML, CSS and JavaScript, with no build step. They work on phones and respect the "reduce motion" setting. I adapted the visual design from the Relay template by [GetLayers](https://www.getlayers.ai/?via=rishekesh) (affiliate link) and rewrote all the content for this project.

**Secure by default.** I went through the usual attacks one by one (fake headers to dodge the rate limit, running up the AWS bill, brute-forcing the admin key, huge uploads, prompt injection, script injection) and added a test for each defence. The details are in [SECURITY.md](SECURITY.md).

**Free to run locally.** There's an offline mode with stand-in models and an in-memory store, so the tests, CI and the local demo don't need an AWS account or cost anything.

## How it's deployed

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

Everything is in Terraform. CloudFront gives the demo an HTTPS address and is the only way in. The load balancer refuses anything that didn't come through CloudFront. The app runs on ECS Fargate, and the database sits in private subnets. Passwords live in Secrets Manager. GitHub Actions deploys through OIDC, so there are no AWS keys stored anywhere, and if a new version fails its health checks, ECS rolls it back on its own.

I wrote up two of the bigger decisions: [why I used pgvector instead of Bedrock Knowledge Bases](docs/adr/0001-pgvector-over-bedrock-knowledge-bases.md) and [why ECS Fargate instead of Lambda](docs/adr/0002-ecs-fargate-over-lambda.md). The request and ingestion flows are drawn out in [docs/architecture.md](docs/architecture.md).

## Run it yourself

You need Python 3.12. No AWS account required.

```bash
python -m venv .venv
.venv/Scripts/activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python scripts/dev_server.py    # http://localhost:8010, sample docs pre-loaded
```

The local admin key for uploads is `change-me-local-admin-key`.

**With the real models:** log in with the AWS CLI (`aws configure` or `aws sso login`), make sure your account has access to Claude and Titan in your region, then:

```bash
cp .env.example .env            # then set LLM_PROVIDER=bedrock
python scripts/dev_server.py
```

**With a real Postgres database (Docker):**

```bash
docker compose up --build                        # offline models, real pgvector
LLM_PROVIDER=bedrock docker compose up --build   # Bedrock, using your ~/.aws profile
python scripts/ingest.py sample_docs --url http://localhost:8000 --admin-key change-me-local-admin-key
```

## Tests and evals

```bash
pytest                                                   # 51 tests; the pgvector test needs TEST_DATABASE_URL
python -m evals.run_evals                                # offline: measures retrieval
LLM_PROVIDER=bedrock python -m evals.run_evals --judge   # real models plus an AI grader (costs a little)
```

These are my offline numbers on the sample set. Offline mode uses a stand-in instead of Claude, so it only measures retrieval. I'll add the Bedrock numbers once I've run them against the real models.

| Metric | Offline | Bedrock |
|---|---|---|
| Right document in the top 5 (hit@5) | 100% | coming soon |
| How high it ranks (MRR) | 0.955 | coming soon |
| Answer contains the expected fact | n/a | coming soon |
| Says "I don't know" when it should | n/a | coming soon |

## Deploying to AWS

I wrote a step-by-step guide in [docs/PROJECT_NOTES.md](docs/PROJECT_NOTES.md#7-deploying-to-aws). The short version:

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # set github_repository
terraform init
terraform apply -var desired_count=0           # 1. all infrastructure, app scaled to zero
terraform output github_actions_variables      # 2. add these as GitHub repository variables
#                                                3. run the Deploy workflow once (builds and pushes the image)
terraform apply                                # 4. start the app
terraform output app_url
```

You don't need Docker on your machine, because GitHub Actions builds the image. After that, every push to `main` that passes CI deploys itself.

It costs roughly US$70–90 a month while it's running (load balancer, Fargate, database and public IP addresses), plus whatever Bedrock charges for tokens. Between demos I scale it to zero with `desired_count = 0`, or tear it down with `terraform destroy`.

## API

| Method | Path | Auth | What it does |
|---|---|---|---|
| `POST` | `/api/chat` | rate-limited | Question in, JSON answer with sources and citations out |
| `POST` | `/api/chat/stream` | rate-limited | Same, streamed as Server-Sent Events: `sources`, then `delta`s, then `done` |
| `GET` | `/api/documents` | none | Lists the indexed documents |
| `POST` | `/api/documents` | `X-Admin-Key` | Uploads and indexes a PDF, Markdown or text file |
| `DELETE` | `/api/documents/{id}` | `X-Admin-Key` | Removes a document and its chunks |
| `GET` | `/health`, `/ready` | none | Liveness, and readiness (which checks the database) |

There's an interactive API explorer at `/docs`.

## Where things are

```
app/                the FastAPI app, retrieval and answering, Bedrock and offline providers, pgvector and in-memory stores
app/static/         index.html (landing), chat.html (the app), site/ (motion engine, particle stream, styles), assets/
evals/              the eval questions and the runner
infra/terraform/    the AWS infrastructure
scripts/            local dev server and bulk upload
tests/              unit, API, provider, security and pgvector tests
docs/               architecture, decision records, my project notes
```

## Credits

The visual design is adapted from the Relay template by [GetLayers](https://www.getlayers.ai/?via=rishekesh) (affiliate link), which is public domain. I kept its design tokens, motion system, particle shaders and image assets. The content, the chat app and the backend are mine.

## License

MIT
