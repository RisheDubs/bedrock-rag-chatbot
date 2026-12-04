"""Extract plain text from uploaded files."""

import io
from pathlib import PurePath

from pypdf import PdfReader

SUPPORTED_EXTENSIONS = {".pdf", ".md", ".markdown", ".txt"}


class UnsupportedFileError(ValueError):
    pass


def extract_text(filename: str, data: bytes, max_pdf_pages: int = 300) -> str:
    ext = PurePath(filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise UnsupportedFileError(
            f"Unsupported file type '{ext or filename}'. Use PDF, Markdown or plain text."
        )
    if ext == ".pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                raise UnsupportedFileError("Encrypted PDFs are not supported.")
            if len(reader.pages) > max_pdf_pages:
                raise UnsupportedFileError(
                    f"PDF has {len(reader.pages)} pages; the limit is {max_pdf_pages}."
                )
            pages = [page.extract_text() or "" for page in reader.pages]
        except UnsupportedFileError:
            raise
        except Exception as exc:  # pypdf raises many error types for bad files
            raise UnsupportedFileError(f"Could not read PDF: {exc}") from exc
        text = "\n\n".join(p.strip() for p in pages if p.strip())
    else:
        text = data.decode("utf-8", errors="replace")
    if not text.strip():
        raise UnsupportedFileError("No text found in the file (scanned PDFs need OCR first).")
    return text


def title_from_filename(filename: str) -> str:
    stem = PurePath(filename).stem
    return stem.replace("_", " ").replace("-", " ").strip().title() or "Untitled"
