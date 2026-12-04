"""Request and response models for the HTTP API."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class HistoryTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    question: str = Field(min_length=1)
    history: list[HistoryTurn] = Field(default_factory=list, max_length=20)


class SourceOut(BaseModel):
    n: int
    document_id: str
    title: str
    chunk_index: int
    snippet: str
    score: float
    similarity: float | None


class ChatResponse(BaseModel):
    answer: str
    sources: list[SourceOut]
    cited: list[int]
    model: str
    stop_reason: str | None
    input_tokens: int
    output_tokens: int
    latency_ms: int


class DocumentOut(BaseModel):
    id: str
    title: str
    source: str
    chunk_count: int
    created_at: datetime


class AppConfigOut(BaseModel):
    app_name: str
    llm_provider: str
    chat_model: str
    vector_store: str
    uploads_enabled: bool
    max_upload_mb: int
