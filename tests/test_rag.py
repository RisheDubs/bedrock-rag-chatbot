from app.providers import ChatMessage, ChatResult, StreamEvent
from app.rag import NO_ANSWER, REFUSAL_ANSWER, RagService, Source, build_user_message, cited_numbers


def _source(n: int, title: str = "Doc") -> Source:
    return Source(n, "d", title, 0, f"content {n}", 0.1, 0.5)


def test_user_message_wraps_sources_and_escapes_titles():
    msg = build_user_message("Why?", [_source(1, 'A "quoted" <title>')])
    assert '<source id="1" title="A &quot;quoted&quot; &lt;title&gt;">' in msg
    assert msg.endswith("Question: Why?")


def test_cited_numbers_ignores_unknown_and_duplicates():
    assert cited_numbers("A [2] b [1][2] c [9]", [_source(1), _source(2)]) == [2, 1]


class RefusingChat:
    def complete(self, system, messages):
        return ChatResult("", "refusal", "m")

    def stream(self, system, messages):
        yield StreamEvent(delta="partial")
        yield StreamEvent(done=ChatResult("partial", "refusal", "m"))


class RecordingChat:
    def __init__(self):
        self.messages = None

    def complete(self, system, messages):
        self.messages = messages
        return ChatResult("Answer [1].", "end_turn", "m", 10, 3)

    def stream(self, system, messages):
        yield StreamEvent(done=self.complete(system, messages))


def _service(settings, chat):
    from app.providers.fake import FakeEmbedder
    from app.store.memory import MemoryStore

    rag = RagService(settings, MemoryStore(), FakeEmbedder(settings.embed_dim), chat)
    rag.ingest_text("Bikes can be returned within 30 days.", "Returns", "returns.md")
    return rag


def test_no_sources_skips_the_model(settings):
    rag = _service(settings, RecordingChat())
    answer = rag.ask("zebra xylophone quasar")
    assert answer.text == NO_ANSWER
    assert rag.chat.messages is None


def test_refusal_is_replaced_with_safe_message(settings):
    rag = _service(settings, RefusingChat())
    assert rag.ask("Can bikes be returned?").text == REFUSAL_ANSWER
    events = list(rag.ask_stream("Can bikes be returned?"))
    assert ("replace", REFUSAL_ANSWER) in events
    assert events[-1][1].text == REFUSAL_ANSWER


def test_history_is_trimmed_and_starts_with_user(settings):
    chat = RecordingChat()
    rag = _service(settings, chat)
    settings.history_turns = 1
    history = [
        ChatMessage("user", "q1"),
        ChatMessage("assistant", "a1"),
        ChatMessage("assistant", "dangling"),
        ChatMessage("user", "q2"),
        ChatMessage("assistant", "a2"),
    ]
    answer = rag.ask("Can bikes be returned?", history)
    assert [m.content for m in chat.messages[:-1]] == ["q2", "a2"]
    assert chat.messages[-1].content.startswith("<sources>")
    assert answer.cited == [1]


def test_duplicate_upload_is_rejected(settings):
    import pytest

    from app.rag import DuplicateDocument

    rag = _service(settings, RecordingChat())
    with pytest.raises(DuplicateDocument):
        rag.ingest_text("Bikes can be returned within 30 days.", "Again", "again.md")
