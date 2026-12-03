import pytest

from app.chunking import chunk_text


def test_short_text_is_one_chunk():
    assert chunk_text("Hello world. This is short.") == ["Hello world. This is short."]


def test_heading_is_prefixed_to_each_chunk():
    text = "# Returns\n\n" + "\n\n".join(f"Paragraph {i} " + "word " * 60 for i in range(6))
    chunks = chunk_text(text, size=400, overlap=50)
    assert len(chunks) > 1
    assert all(c.startswith("Returns\n") for c in chunks)
    assert all(len(c) <= 400 + 60 for c in chunks)  # small slack for the overlap


def test_substantial_sections_stay_separate():
    alpha, beta = "alpha " * 50, "beta " * 50
    chunks = chunk_text(f"# A\n{alpha}\n\n# B\n{beta}", size=500)
    assert [c.split("\n")[0] for c in chunks] == ["A", "B"]


def test_tiny_section_is_folded_into_the_next():
    body = "Returns are accepted within 30 days. " * 8
    chunks = chunk_text(f"# Policy title\n*Fictional demo.*\n\n## Returns\n{body}", size=1000)
    assert len(chunks) == 1
    assert chunks[0].startswith("Returns\nPolicy title\n*Fictional demo.*")


def test_overlap_repeats_end_of_previous_chunk():
    paras = [f"Sentence number {i} has some words in it." for i in range(40)]
    chunks = chunk_text("\n\n".join(paras), size=300, overlap=80)
    assert len(chunks) > 2
    tail_words = chunks[0].split()[-3:]
    assert " ".join(tail_words) in chunks[1]


def test_very_long_sentence_is_split_on_words():
    chunks = chunk_text("x" * 50 + " " + "word " * 500, size=200, overlap=0)
    assert all(len(c) <= 200 for c in chunks)


def test_invalid_size():
    with pytest.raises(ValueError):
        chunk_text("text", size=0)
