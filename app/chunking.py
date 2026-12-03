"""Split documents into overlapping chunks that respect headings and paragraphs."""

import re

_HEADING = re.compile(r"^#{1,6}\s+(.*)$")


def _sections(text: str) -> list[tuple[str, str]]:
    """Split markdown-ish text into (heading, body) sections."""
    sections: list[tuple[str, str]] = []
    heading, lines = "", []
    for line in text.splitlines():
        match = _HEADING.match(line.strip())
        if match:
            if any(part.strip() for part in lines):
                sections.append((heading, "\n".join(lines).strip()))
            heading, lines = match.group(1).strip(), []
        else:
            lines.append(line)
    if any(part.strip() for part in lines):
        sections.append((heading, "\n".join(lines).strip()))
    return _merge_short(sections)


def _merge_short(sections: list[tuple[str, str]], min_chars: int = 200) -> list[tuple[str, str]]:
    """Fold very short sections (a title plus one line, say) into the section after them.

    On their own they make tiny chunks that match almost any query and crowd out
    the chunks that actually answer it.
    """
    merged: list[tuple[str, str]] = []
    carry = ""
    for i, (heading, body) in enumerate(sections):
        if carry:
            body = f"{carry}\n\n{body}"
            carry = ""
        if len(body) < min_chars and i < len(sections) - 1:
            carry = f"{heading}\n{body}" if heading else body
            continue
        merged.append((heading, body))
    return merged


def _split_long(paragraph: str, size: int) -> list[str]:
    """Break a paragraph longer than `size` at sentence, then word, boundaries."""
    if len(paragraph) <= size:
        return [paragraph]
    pieces, current = [], ""
    for sentence in re.split(r"(?<=[.!?])\s+", paragraph):
        while len(sentence) > size:  # a single huge "sentence": cut on words
            cut = sentence.rfind(" ", 0, size)
            cut = cut if cut > 0 else size
            pieces.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if current and len(current) + len(sentence) + 1 > size:
            pieces.append(current.strip())
            current = sentence
        else:
            current = f"{current} {sentence}" if current else sentence
    if current.strip():
        pieces.append(current.strip())
    return pieces


def chunk_text(text: str, size: int = 1200, overlap: int = 200) -> list[str]:
    """Return chunks of roughly `size` characters.

    Each chunk is prefixed with its section heading so it still makes sense on its
    own, and consecutive chunks in a section share up to `overlap` characters.
    """
    if size <= 0:
        raise ValueError("size must be positive")
    overlap = max(0, min(overlap, size // 2))
    chunks: list[str] = []
    for heading, body in _sections(text):
        prefix = f"{heading}\n" if heading else ""
        budget = max(size - len(prefix), size // 2)
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", body) if p.strip()]
        units = [piece for p in paragraphs for piece in _split_long(p, budget)]

        current = ""
        for unit in units:
            if current and len(current) + len(unit) + 2 > budget:
                chunks.append(prefix + current)
                tail = current[-overlap:] if overlap else ""
                if tail and " " in tail:
                    tail = tail[tail.find(" ") + 1 :]  # start the overlap on a word boundary
                current = f"{tail}\n\n{unit}" if tail else unit
            else:
                current = f"{current}\n\n{unit}" if current else unit
        if current.strip():
            chunks.append(prefix + current)
    return [c.strip() for c in chunks if c.strip()]
