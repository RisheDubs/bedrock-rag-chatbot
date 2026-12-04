"""FastAPI application: chat API (JSON + streaming), document management and the web UI."""

import hmac
import json
import logging
from collections.abc import Iterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .config import Settings, get_settings
from .loaders import SUPPORTED_EXTENSIONS, UnsupportedFileError
from .observability import configure_logging
from .providers import ChatMessage, ChatModel, Embedder, ProviderError
from .rag import Answer, DocumentTooLarge, DuplicateDocument, RagService, Source
from .ratelimit import RateLimiter
from .schemas import (
    AppConfigOut,
    ChatRequest,
    ChatResponse,
    DocumentOut,
    SourceOut,
)
from .security import (
    BodySizeLimitMiddleware,
    BudgetedChatModel,
    DailyBudget,
    SecurityHeadersMiddleware,
    build_csp,
    client_ip,
    inline_script_hashes,
)
from .store import Document, VectorStore

log = logging.getLogger(__name__)
STATIC_DIR = Path(__file__).parent / "static"


class SiteStaticFiles(StaticFiles):
    """Code (JS/CSS) is revalidated on every load so a deploy is never half-applied;
    images and fonts under /static/assets are cached for a day."""

    def file_response(self, full_path, *args, **kwargs):
        response = super().file_response(full_path, *args, **kwargs)
        immutable = "/assets/" in str(full_path).replace("\\", "/")
        response.headers["Cache-Control"] = "public, max-age=86400" if immutable else "no-cache"
        return response


def build_components(settings: Settings) -> tuple[VectorStore, Embedder, ChatModel]:
    if settings.llm_provider == "bedrock":
        from .providers.bedrock import ClaudeChatModel, TitanEmbedder

        embedder, chat = TitanEmbedder(settings), ClaudeChatModel(settings)
    else:
        from .providers.fake import FakeChatModel, FakeEmbedder

        embedder, chat = FakeEmbedder(settings.embed_dim), FakeChatModel()

    if settings.vector_store == "pgvector":
        from .store.pgvector import PgVectorStore

        store = PgVectorStore(settings.dsn, settings.embed_dim)
    else:
        from .store.memory import MemoryStore

        store = MemoryStore()
    return store, embedder, chat


def _source_out(s: Source) -> SourceOut:
    return SourceOut(
        n=s.n,
        document_id=s.document_id,
        title=s.title,
        chunk_index=s.chunk_index,
        snippet=s.snippet(),
        score=s.score,
        similarity=s.similarity,
    )


def _document_out(d: Document) -> DocumentOut:
    return DocumentOut(
        id=d.id, title=d.title, source=d.source, chunk_count=d.chunk_count, created_at=d.created_at
    )


def _answer_out(a: Answer) -> ChatResponse:
    return ChatResponse(
        answer=a.text,
        sources=[_source_out(s) for s in a.sources],
        cited=a.cited,
        model=a.model,
        stop_reason=a.stop_reason,
        input_tokens=a.input_tokens,
        output_tokens=a.output_tokens,
        latency_ms=a.latency_ms,
    )


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def cap_history(turns: list[ChatMessage], max_chars: int) -> list[ChatMessage]:
    """Keep the most recent turns that fit in `max_chars`.

    History comes from the client, so it is untrusted: without a cap, every
    request could ship a huge fake transcript to the model at our expense.
    """
    kept: list[ChatMessage] = []
    total = 0
    for turn in reversed(turns):
        total += len(turn.content)
        if total > max_chars:
            break
        kept.append(turn)
    return list(reversed(kept))


def seed_documents(rag: RagService, folder: Path) -> None:
    """Index the demo documents on first start (skips files already indexed)."""
    if not folder.is_dir():
        log.warning("seed folder not found", extra={"folder": str(folder)})
        return
    for path in sorted(folder.iterdir()):
        if path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            continue
        try:
            rag.ingest_bytes(path.name, path.read_bytes())
        except DuplicateDocument:
            pass
        except Exception:
            log.exception("could not seed document", extra={"file": path.name})


def create_app(
    settings: Settings | None = None,
    store: VectorStore | None = None,
    embedder: Embedder | None = None,
    chat: ChatModel | None = None,
) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings.log_level)
    if store is None or embedder is None or chat is None:
        default_store, default_embedder, default_chat = build_components(settings)
        store, embedder, chat = (
            store or default_store,
            embedder or default_embedder,
            chat or default_chat,
        )
    chat = BudgetedChatModel(chat, DailyBudget(settings.max_chat_calls_per_day))
    rag = RagService(settings, store, embedder, chat)
    limiter = RateLimiter(settings.rate_limit_per_minute)
    admin_failures = RateLimiter(settings.admin_failures_per_15min, window_seconds=900)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        store.init()
        if settings.seed_docs_dir and not store.list_documents():
            seed_documents(rag, Path(settings.seed_docs_dir))
        log.info(
            "app started",
            extra={"llm_provider": settings.llm_provider, "vector_store": settings.vector_store},
        )
        yield
        close = getattr(store, "close", None)
        if close:
            close()

    app = FastAPI(
        title=settings.app_name,
        version="1.0.0",
        lifespan=lifespan,
        docs_url="/docs" if settings.docs_enabled else None,
        redoc_url=None,
        openapi_url="/openapi.json" if settings.docs_enabled else None,
    )
    app.state.rag = rag
    app.add_middleware(
        BodySizeLimitMiddleware,
        json_limit=settings.max_json_body_kb * 1024,
        upload_limit=settings.max_upload_mb * 1024 * 1024 + 64 * 1024,  # + multipart overhead
    )
    csp = build_csp(inline_script_hashes(STATIC_DIR / "index.html", STATIC_DIR / "chat.html"))
    app.add_middleware(SecurityHeadersMiddleware, csp=csp)

    # ---------- dependencies ----------

    def rate_limited(request: Request) -> None:
        allowed, retry_after = limiter.allow(client_ip(request, settings.trusted_proxy_hops))
        if not allowed:
            raise HTTPException(
                429, "Too many questions. Please wait a moment.", {"Retry-After": str(retry_after)}
            )

    def require_admin(request: Request, x_admin_key: str | None = Header(default=None)) -> None:
        if not settings.admin_api_key:
            raise HTTPException(503, "Document uploads are disabled (ADMIN_API_KEY is not set).")
        ip = client_ip(request, settings.trusted_proxy_hops)
        # after too many wrong keys, refuse every attempt for a while (brute-force lockout)
        wait = admin_failures.blocked(ip)
        if wait:
            raise HTTPException(
                429, "Too many failed attempts. Try again later.", {"Retry-After": str(wait)}
            )
        if not x_admin_key or not hmac.compare_digest(
            x_admin_key.encode(), settings.admin_api_key.encode()
        ):
            admin_failures.allow(ip)
            log.warning("admin key rejected", extra={"client_ip": ip})
            raise HTTPException(401, "Invalid or missing admin key.")

    def validate_question(body: ChatRequest) -> ChatRequest:
        if len(body.question) > settings.max_question_chars:
            raise HTTPException(422, f"Question is too long (max {settings.max_question_chars}).")
        return body

    # ---------- health ----------

    @app.get("/health", include_in_schema=False)
    def health() -> dict:
        return {"status": "ok"}

    @app.get("/ready", include_in_schema=False)
    def ready() -> dict:
        if not store.healthy():
            raise HTTPException(503, "Database unavailable")
        return {"status": "ready"}

    # ---------- API ----------

    @app.get("/api/config", response_model=AppConfigOut)
    def app_config() -> AppConfigOut:
        return AppConfigOut(
            app_name=settings.app_name,
            llm_provider=settings.llm_provider,
            chat_model=settings.chat_model_id if settings.llm_provider == "bedrock" else "fake",
            vector_store=settings.vector_store,
            uploads_enabled=bool(settings.admin_api_key),
            max_upload_mb=settings.max_upload_mb,
        )

    @app.get("/api/documents", response_model=list[DocumentOut])
    def list_documents() -> list[DocumentOut]:
        return [_document_out(d) for d in store.list_documents()]

    @app.post(
        "/api/documents",
        response_model=DocumentOut,
        status_code=201,
        dependencies=[Depends(require_admin)],
    )
    def upload_document(file: UploadFile = File(...), title: str | None = Form(default=None)):
        max_bytes = settings.max_upload_mb * 1024 * 1024
        data = file.file.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise HTTPException(413, f"File is larger than {settings.max_upload_mb} MB.")
        filename = Path(file.filename or "upload.txt").name[:200]
        title = (title or "").strip()[:200] or None
        try:
            doc = rag.ingest_bytes(filename, data, title=title)
        except DocumentTooLarge as exc:
            raise HTTPException(413, str(exc)) from exc
        except UnsupportedFileError as exc:
            raise HTTPException(415, str(exc)) from exc
        except DuplicateDocument as exc:
            raise HTTPException(409, f"Already uploaded as '{exc.document.title}'.") from exc
        except ProviderError as exc:
            raise HTTPException(503 if exc.retryable else 502, str(exc)) from exc
        return _document_out(doc)

    @app.delete(
        "/api/documents/{document_id}", status_code=204, dependencies=[Depends(require_admin)]
    )
    def delete_document(document_id: str) -> None:
        if not store.delete_document(document_id):
            raise HTTPException(404, "Document not found.")

    def _history(body: ChatRequest) -> list[ChatMessage]:
        turns = [ChatMessage(t.role, t.content) for t in body.history]
        return cap_history(turns, settings.max_history_chars)

    @app.post("/api/chat", response_model=ChatResponse, dependencies=[Depends(rate_limited)])
    def chat_endpoint(body: ChatRequest = Depends(validate_question)) -> ChatResponse:
        try:
            answer = rag.ask(body.question.strip(), _history(body))
        except ProviderError as exc:
            raise HTTPException(503 if exc.retryable else 502, str(exc)) from exc
        return _answer_out(answer)

    @app.post("/api/chat/stream", dependencies=[Depends(rate_limited)])
    def chat_stream(body: ChatRequest = Depends(validate_question)) -> StreamingResponse:
        def events() -> Iterator[str]:
            try:
                for kind, payload in rag.ask_stream(body.question.strip(), _history(body)):
                    if kind == "sources":
                        yield _sse("sources", [_source_out(s).model_dump() for s in payload])
                    elif kind == "delta":
                        yield _sse("delta", {"text": payload})
                    elif kind == "replace":
                        yield _sse("replace", {"text": payload})
                    elif kind == "done":
                        out = _answer_out(payload).model_dump(exclude={"answer", "sources"})
                        yield _sse("done", out)
            except ProviderError as exc:
                yield _sse("error", {"message": str(exc), "retryable": exc.retryable})
            except Exception:
                log.exception("streaming answer failed")
                yield _sse("error", {"message": "Something went wrong.", "retryable": True})

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    # ---------- web UI ----------

    no_cache = {"Cache-Control": "no-cache"}

    @app.get("/", include_in_schema=False)
    def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html", headers=no_cache)

    @app.get("/chat", include_in_schema=False)
    def chat_page() -> FileResponse:
        return FileResponse(STATIC_DIR / "chat.html", headers=no_cache)

    app.mount("/static", SiteStaticFiles(directory=STATIC_DIR), name="static")
    app.state.supported_extensions = sorted(SUPPORTED_EXTENSIONS)
    return app


def _app_factory() -> FastAPI:
    return create_app()


# `uvicorn app.main:app` imports this module-level app.
app = _app_factory()
