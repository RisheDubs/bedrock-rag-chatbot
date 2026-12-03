"""Offline providers: deterministic embeddings and an extractive "LLM".

They let the whole app, the tests and the evals run with no AWS account. The
embeddings are a hashed bag of words, so retrieval still behaves sensibly for
questions that share words with the documents.
"""

import hashlib
import re

import numpy as np

from ..store.memory import tokenize
from .base import ChatMessage, ChatResult, StreamEvent

_SOURCE_BLOCK = re.compile(r'<source id="(\d+)"[^>]*>\s*(.*?)\s*</source>', re.S)


class FakeEmbedder:
    def __init__(self, dim: int = 1024) -> None:
        self.dim = dim

    def _vector(self, text: str) -> list[float]:
        vec = np.zeros(self.dim, dtype=np.float32)
        tokens = tokenize(text)
        for token in tokens:
            h = int.from_bytes(hashlib.blake2b(token.encode(), digest_size=8).digest(), "big")
            vec[h % self.dim] += 1.0 if (h >> 32) & 1 else -1.0
        norm = np.linalg.norm(vec)
        return (vec / norm if norm else vec).tolist()

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vector(t) for t in texts]


class FakeChatModel:
    """Answers with the most relevant sentence from the first source, citing it."""

    model = "fake-extractive"

    def _answer(self, system: str, messages: list[ChatMessage]) -> str:
        question = messages[-1].content
        sources = _SOURCE_BLOCK.findall(question)
        q_tokens = set(tokenize(question.rsplit("</sources>", 1)[-1]))
        if not sources:
            return "I don't know based on the provided documents."
        best, best_score = None, 0
        for source_id, body in sources:
            for sentence in re.split(r"(?<=[.!?])\s+|\n+", body):
                score = len(q_tokens & set(tokenize(sentence)))
                if score > best_score and len(sentence.split()) >= 6:  # skip headings
                    best, best_score = (source_id, sentence.strip()), score
        # Abstain unless the best sentence covers a fair share of the question's words.
        if best is None or best_score < max(1, len(q_tokens) / 3):
            return "I don't know based on the provided documents."
        return f"{best[1]} [{best[0]}]"

    def complete(self, system, messages):
        text = self._answer(system, messages)
        return ChatResult(text, "end_turn", self.model, 0, len(text.split()))

    def stream(self, system, messages):
        text = self._answer(system, messages)
        for word in re.findall(r"\S+\s*", text):
            yield StreamEvent(delta=word)
        yield StreamEvent(done=ChatResult(text, "end_turn", self.model, 0, len(text.split())))
