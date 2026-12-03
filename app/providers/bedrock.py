"""Amazon Bedrock providers: Titan Text Embeddings V2 and Claude (via the Anthropic SDK)."""

import json
import logging
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor

import anthropic
import boto3
from anthropic import AnthropicBedrockMantle, BetaFallbackState, BetaRefusalFallbackMiddleware
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from ..config import Settings
from .base import ChatMessage, ChatResult, ProviderError, StreamEvent

log = logging.getLogger(__name__)

_RETRYABLE_AWS = {"ThrottlingException", "ServiceUnavailableException", "ModelNotReadyException"}


class TitanEmbedder:
    """amazon.titan-embed-text-v2:0, normalised vectors (so cosine == dot product)."""

    def __init__(self, settings: Settings) -> None:
        self.dim = settings.embed_dim
        self.model_id = settings.embed_model_id
        self._client = boto3.client(
            "bedrock-runtime",
            region_name=settings.aws_region,
            config=Config(retries={"max_attempts": 6, "mode": "adaptive"}),
        )

    def _embed_one(self, text: str) -> list[float]:
        body = json.dumps({"inputText": text[:40000], "dimensions": self.dim, "normalize": True})
        try:
            resp = self._client.invoke_model(modelId=self.model_id, body=body)
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            raise ProviderError(f"Embedding failed: {code}", code in _RETRYABLE_AWS) from exc
        except BotoCoreError as exc:
            raise ProviderError(f"Embedding failed: {exc}", retryable=True) from exc
        return json.loads(resp["body"].read())["embedding"]

    def embed(self, texts: list[str]) -> list[list[float]]:
        # Titan V2 takes one input per call, so fan out a few requests at a time.
        with ThreadPoolExecutor(max_workers=8) as pool:
            return list(pool.map(self._embed_one, texts))


class ClaudeChatModel:
    """Claude on Bedrock through the Anthropic SDK's Mantle (Messages API) client.

    If the primary model declines a request (stop_reason "refusal"), the SDK's
    client-side fallback middleware retries it once on `fallback_model_id`.
    """

    def __init__(self, settings: Settings) -> None:
        self.model = settings.chat_model_id
        self.effort = settings.chat_effort
        self.max_tokens = settings.chat_max_tokens
        middleware = []
        if settings.fallback_model_id:
            middleware.append(
                BetaRefusalFallbackMiddleware([{"model": settings.fallback_model_id}])
            )
        self._client = AnthropicBedrockMantle(
            aws_region=settings.aws_region, middleware=middleware, max_retries=3
        )

    def _params(self, system: str, messages: list[ChatMessage]) -> dict:
        return {
            "model": self.model,
            "max_tokens": self.max_tokens,
            "system": system,
            "messages": [{"role": m.role, "content": m.content} for m in messages],
            # Adaptive thinking is always on for this model; effort sets how hard it thinks.
            "output_config": {"effort": self.effort},
        }

    @staticmethod
    def _wrap(exc: Exception) -> ProviderError:
        if isinstance(exc, anthropic.RateLimitError):
            return ProviderError("The AI service is busy. Please try again shortly.", True)
        if isinstance(exc, anthropic.APIStatusError):
            log.error("Bedrock error %s: %s", exc.status_code, exc.message)
            return ProviderError("The AI service returned an error.", exc.status_code >= 500)
        if isinstance(exc, anthropic.APIConnectionError):
            return ProviderError("Could not reach the AI service.", True)
        return ProviderError(str(exc))

    @staticmethod
    def _result(message) -> ChatResult:
        text = "".join(b.text for b in message.content if getattr(b, "type", "") == "text")
        return ChatResult(
            text=text,
            stop_reason=message.stop_reason,
            model=message.model,
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
        )

    def complete(self, system: str, messages: list[ChatMessage]) -> ChatResult:
        try:
            with BetaFallbackState():  # one state per conversation turn
                message = self._client.beta.messages.create(**self._params(system, messages))
        except anthropic.APIError as exc:
            raise self._wrap(exc) from exc
        return self._result(message)

    def stream(self, system: str, messages: list[ChatMessage]) -> Iterator[StreamEvent]:
        try:
            with (
                BetaFallbackState(),
                self._client.beta.messages.stream(**self._params(system, messages)) as stream,
            ):
                for event in stream:
                    if event.type == "content_block_delta" and event.delta.type == "text_delta":
                        yield StreamEvent(delta=event.delta.text)
                final = stream.get_final_message()
        except anthropic.APIError as exc:
            raise self._wrap(exc) from exc
        yield StreamEvent(done=self._result(final))
