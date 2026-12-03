"""Provider interfaces for embeddings and chat."""

from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class ChatMessage:
    role: str  # "user" or "assistant"
    content: str


@dataclass
class ChatResult:
    text: str
    stop_reason: str | None
    model: str
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass
class StreamEvent:
    """A text delta while streaming, or the final result (`done` set) at the end."""

    delta: str = ""
    done: ChatResult | None = None
    meta: dict = field(default_factory=dict)


class Embedder(Protocol):
    dim: int

    def embed(self, texts: list[str]) -> list[list[float]]: ...


class ChatModel(Protocol):
    def complete(self, system: str, messages: list[ChatMessage]) -> ChatResult: ...

    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[StreamEvent]: ...


class ProviderError(RuntimeError):
    """A provider call failed. `retryable` tells the caller whether trying again may help."""

    def __init__(self, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.retryable = retryable
