from dataclasses import dataclass
from pathlib import Path

import docx


@dataclass
class DocChunk:
    text: str
    page: int
    chunk_index: int


def _chunk_text(text: str, chunk_size: int = 750, overlap: int = 120) -> list[str]:
    cleaned = " ".join(text.split())
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    while start < len(cleaned):
        end = start + chunk_size
        chunk = cleaned[start:end].strip()
        if chunk:
            chunks.append(chunk)
        if end >= len(cleaned):
            break
        start = max(end - overlap, start + 1)
    return chunks


def read_docx_text(path: Path) -> str:
    document = docx.Document(str(path))
    parts: list[str] = []
    for p in document.paragraphs:
        if p.text and p.text.strip():
            parts.append(p.text.strip())
    for table in document.tables:
        for row in table.rows:
            row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
            if row_text:
                parts.append(row_text)
    return "\n\n".join(parts)


def write_docx_text(path: Path, content: str) -> None:
    document = docx.Document()
    for block in content.splitlines():
        line = block.strip()
        if line:
            document.add_paragraph(line)
    document.save(str(path))


def parse_document(path: Path) -> list[DocChunk]:
    if path.suffix.lower() != ".docx":
        return []
    full_text = read_docx_text(path)
    chunks: list[DocChunk] = []
    for idx, piece in enumerate(_chunk_text(full_text)):
        chunks.append(DocChunk(text=piece, page=1, chunk_index=idx))
    return chunks
