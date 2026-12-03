"""Bedrock providers with the AWS clients stubbed out (no network, no credentials)."""

import io
import json
from types import SimpleNamespace as NS

import anthropic
import httpx
import pytest
from botocore.exceptions import ClientError

from app.providers import ChatMessage, ProviderError
from app.providers.bedrock import ClaudeChatModel, TitanEmbedder


@pytest.fixture
def bedrock_settings(settings, monkeypatch):
    monkeypatch.setenv("AWS_ACCESS_KEY_ID", "test")
    monkeypatch.setenv("AWS_SECRET_ACCESS_KEY", "test")
    settings.llm_provider = "bedrock"
    return settings


def _message(text="Hello [1].", stop="end_turn"):
    return NS(
        content=[NS(type="thinking", thinking=""), NS(type="text", text=text)],
        stop_reason=stop,
        model="anthropic.claude-opus-5-5",
        usage=NS(input_tokens=120, output_tokens=8),
    )


class StubStream:
    def __init__(self, events, final):
        self._events, self._final = events, final

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def __iter__(self):
        return iter(self._events)

    def get_final_message(self):
        return self._final


def _delta(text):
    return NS(type="content_block_delta", delta=NS(type="text_delta", text=text))


def test_complete_extracts_text_and_usage(bedrock_settings):
    model = ClaudeChatModel(bedrock_settings)
    calls = {}

    def create(**params):
        calls.update(params)
        return _message()

    model._client = NS(beta=NS(messages=NS(create=create)))
    result = model.complete("sys", [ChatMessage("user", "hi")])
    assert result.text == "Hello [1]."
    assert (result.input_tokens, result.output_tokens) == (120, 8)
    assert calls["output_config"] == {"effort": "low"}
    assert calls["model"] == "anthropic.claude-opus-5-5"
    assert "thinking" not in calls  # adaptive thinking is the model default


def test_stream_yields_text_deltas_then_result(bedrock_settings):
    model = ClaudeChatModel(bedrock_settings)
    events = [
        NS(type="message_start"),
        NS(type="content_block_delta", delta=NS(type="thinking_delta", thinking="")),
        _delta("Hello "),
        _delta("[1]."),
        NS(type="message_stop"),
    ]
    model._client = NS(
        beta=NS(messages=NS(stream=lambda **p: StubStream(events, _message("Hello [1]."))))
    )
    out = list(model.stream("sys", [ChatMessage("user", "hi")]))
    assert [e.delta for e in out if e.delta] == ["Hello ", "[1]."]
    assert out[-1].done.text == "Hello [1]."


def test_rate_limit_is_retryable_provider_error(bedrock_settings):
    model = ClaudeChatModel(bedrock_settings)
    request = httpx.Request("POST", "https://example.invalid")
    response = httpx.Response(429, request=request)

    def create(**_):
        raise anthropic.RateLimitError("slow down", response=response, body=None)

    model._client = NS(beta=NS(messages=NS(create=create)))
    with pytest.raises(ProviderError) as info:
        model.complete("sys", [ChatMessage("user", "hi")])
    assert info.value.retryable


def test_titan_embedder_request_and_errors(bedrock_settings):
    embedder = TitanEmbedder(bedrock_settings)
    bodies = []

    def invoke_model(modelId, body):
        bodies.append(json.loads(body))
        return {"body": io.BytesIO(json.dumps({"embedding": [0.1, 0.2]}).encode())}

    embedder._client = NS(invoke_model=invoke_model)
    assert embedder.embed(["a", "b"]) == [[0.1, 0.2], [0.1, 0.2]]
    assert bodies[0] == {"inputText": "a", "dimensions": 1024, "normalize": True}

    def throttled(modelId, body):
        raise ClientError({"Error": {"Code": "ThrottlingException"}}, "InvokeModel")

    embedder._client = NS(invoke_model=throttled)
    with pytest.raises(ProviderError) as info:
        embedder.embed(["a"])
    assert info.value.retryable
