"""Security controls: response headers + CSP, request size limits, the real client
IP behind proxies, and a daily cost circuit breaker for model calls.

The middlewares are plain ASGI (not BaseHTTPMiddleware) so they never buffer the
streamed (SSE) answers.
"""

import base64
import hashlib
import json
import re
import threading
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .providers import ChatMessage, ChatModel, ChatResult, ProviderError, StreamEvent

# ---------------- client IP ----------------


def client_ip(request: Request, trusted_hops: int) -> str:
    """The caller's IP for rate limiting.

    Each trusted proxy (CloudFront, then the ALB) APPENDS the address it saw to
    X-Forwarded-For, so the real client is `trusted_hops` entries from the right.
    Everything left of that was written by the client and can be forged, so the
    leftmost entry must never be trusted.
    """
    if trusted_hops > 0:
        forwarded = request.headers.get("x-forwarded-for", "")
        parts = [p.strip() for p in forwarded.split(",") if p.strip()]
        if len(parts) >= trusted_hops:
            return parts[-trusted_hops]
    return request.client.host if request.client else "unknown"


# ---------------- security headers ----------------

_INLINE_SCRIPT = re.compile(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.S | re.I)


def inline_script_hashes(*html_files: Path) -> list[str]:
    """CSP hashes for the inline <script> blocks (incl. the import map) of our pages."""
    hashes = []
    for path in html_files:
        if not path.exists():
            continue
        for body in _INLINE_SCRIPT.findall(path.read_text(encoding="utf-8")):
            digest = hashlib.sha256(body.encode("utf-8")).digest()
            hashes.append(f"'sha256-{base64.b64encode(digest).decode()}'")
    return sorted(set(hashes))


def build_csp(script_hashes: list[str]) -> str:
    return "; ".join(
        [
            "default-src 'self'",
            # only our files, the pinned three.js/Lenis CDN, and our exact inline scripts
            f"script-src 'self' https://cdn.jsdelivr.net {' '.join(script_hashes)}".strip(),
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' https://fonts.gstatic.com",
            "img-src 'self' data:",
            "connect-src 'self'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
        ]
    )


# Swagger UI (/docs) ships its own inline script and CDN assets.
DOCS_CSP = (
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
    "img-src 'self' data: https://fastapi.tiangolo.com; frame-ancestors 'none'"
)

BASE_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    # browsers ignore HSTS on plain-HTTP responses, so this is safe for local runs
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "cross-origin-opener-policy": "same-origin",
}


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, csp: str) -> None:
        self.app = app
        self.csp = csp

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope.get("path", "")
        csp = DOCS_CSP if path.startswith("/docs") else self.csp

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = [(k, v) for k, v in message.get("headers", []) if k.lower() != b"server"]
                present = {k.lower() for k, _ in headers}
                for name, value in {**BASE_HEADERS, "content-security-policy": csp}.items():
                    if name.encode() not in present:
                        headers.append((name.encode(), value.encode()))
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_with_headers)


# ---------------- request size limits ----------------


class BodySizeLimitMiddleware:
    """Refuse oversized bodies from the Content-Length header, before anything is read.

    Without this, the multipart parser would spool an arbitrarily large upload to
    disk before the endpoint ever saw it. Bodies without a Content-Length are
    refused too (411), so the limit cannot be dodged with chunked encoding.
    """

    def __init__(self, app: ASGIApp, json_limit: int, upload_limit: int) -> None:
        self.app = app
        self.json_limit = json_limit
        self.upload_limit = upload_limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH"}:
            return await self.app(scope, receive, send)
        limit = self.upload_limit if scope["path"] == "/api/documents" else self.json_limit
        headers = dict(scope.get("headers", []))
        length = headers.get(b"content-length")
        if length is None:
            if headers.get(b"transfer-encoding"):
                return await _reject(send, 411, "A Content-Length header is required.")
            return await self.app(scope, receive, send)  # no body at all
        try:
            size = int(length)
        except ValueError:
            return await _reject(send, 400, "Invalid Content-Length.")
        if size > limit:
            return await _reject(send, 413, f"Request body too large (limit {limit // 1024} KB).")

        received = 0

        async def counted_receive() -> Message:  # in case a client sends more than it declared
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    return {"type": "http.disconnect"}
            return message

        await self.app(scope, counted_receive, send)


async def _reject(send: Send, status: int, detail: str) -> None:
    body = json.dumps({"detail": detail}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode()),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


# ---------------- cost circuit breaker ----------------


class DailyBudget:
    """At most `limit` model calls per UTC day in this process (0 = unlimited)."""

    def __init__(self, limit: int) -> None:
        self.limit = limit
        self._day = ""
        self._count = 0
        self._lock = threading.Lock()

    def take(self) -> None:
        if self.limit <= 0:
            return
        today = datetime.now(UTC).strftime("%Y-%m-%d")
        with self._lock:
            if today != self._day:
                self._day, self._count = today, 0
            if self._count >= self.limit:
                raise ProviderError(
                    "DocuChat has reached its daily question limit. Please try again tomorrow.",
                    retryable=True,
                )
            self._count += 1


class BudgetedChatModel:
    """Wraps a ChatModel so every real model call spends from the daily budget."""

    def __init__(self, inner: ChatModel, budget: DailyBudget) -> None:
        self.inner = inner
        self.budget = budget

    def complete(self, system: str, messages: list[ChatMessage]) -> ChatResult:
        self.budget.take()
        return self.inner.complete(system, messages)

    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[StreamEvent]:
        self.budget.take()
        yield from self.inner.stream(system, messages)
