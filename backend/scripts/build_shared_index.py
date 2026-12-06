"""Build the shared regulation index that "Ask the regulation" searches for every user.

Chunks data/regulations/eu_ai_act.txt along recital, article and annex
boundaries, embeds the chunks with the app's own embedding model and saves a
FAISS index plus a SHA-256 manifest to data/shared_index/. The Docker image
runs it at build time, so the index ships with the image and nobody waits for
embeddings at runtime.

Usage (from backend/):
    python -m scripts.build_shared_index            # build data/shared_index/
    python -m scripts.build_shared_index --dry-run  # only print the chunk stats

Set EMBEDDING_PROVIDER to the provider the server will use (the hosted image
uses "huggingface"); the server skips an index built with another model.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

SOURCE_FILE = BACKEND_DIR / "data" / "regulations" / "eu_ai_act.txt"
SOURCE_NAME = "EU AI Act (Regulation (EU) 2024/1689)"
DEFAULT_OUTPUT = BACKEND_DIR / "data" / "shared_index"
MAX_CHUNK_CHARS = 1500

_ARTICLE_RE = re.compile(r"^Article (\d+)$")
_ANNEX_RE = re.compile(r"^ANNEX ([IVXLC]+)$")
_DIVISION_RE = re.compile(r"^(CHAPTER [IVXLC]+|SECTION \d+)$")
_RECITAL_RE = re.compile(r"^\((\d+)\) ")


@dataclass
class Unit:
    """One recital, article or annex: the pieces a chunk never crosses."""

    section: str
    heading: str
    lines: list[str] = field(default_factory=list)


def parse_units(text: str) -> list[Unit]:
    """Split the act into preamble, recitals, articles and annexes."""
    lines = [line.strip() for line in text.splitlines()]
    start = next(i for i, line in enumerate(lines) if line.startswith("REGULATION (EU)"))
    lines = [line for line in lines[start:] if line]

    units: list[Unit] = [Unit("Preamble", "Preamble")]
    in_recitals = False
    i = 0
    while i < len(lines):
        line = lines[i]
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        if line == "Whereas:":
            in_recitals = True
        elif line == "HAVE ADOPTED THIS REGULATION:":
            # Closes the recitals; the formula itself carries nothing to search.
            in_recitals = False
            i += 1
            continue
        elif in_recitals and _RECITAL_RE.match(line):
            number = _RECITAL_RE.match(line).group(1)
            units.append(Unit(f"Recital {number}", f"Recital {number}", [line]))
            i += 1
            continue
        elif _ARTICLE_RE.match(line):
            section = line
            units.append(Unit(section, f"{section} – {nxt}"))
            i += 2
            continue
        elif _ANNEX_RE.match(line):
            section = f"Annex {_ANNEX_RE.match(line).group(1)}"
            units.append(Unit(section, f"{section} – {nxt}"))
            i += 2
            continue
        elif _DIVISION_RE.match(line):
            # Chapter and section titles head the articles; skip them.
            i += 2
            continue
        units[-1].lines.append(line)
        i += 1
    return [unit for unit in units if unit.lines]


def _split_long_line(line: str, limit: int) -> list[str]:
    """Split one over-long paragraph at sentence ends, then at spaces."""
    pieces: list[str] = []
    current = ""
    for sentence in re.split(r"(?<=[.;:])\s+", line):
        while len(sentence) > limit:
            cut = sentence.rfind(" ", 0, limit)
            cut = cut if cut > 0 else limit
            if current:
                pieces.append(current)
                current = ""
            pieces.append(sentence[:cut])
            sentence = sentence[cut:].lstrip()
        if current and len(current) + 1 + len(sentence) > limit:
            pieces.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        pieces.append(current)
    return pieces


def _pack(heading: str, lines: list[str], limit: int = MAX_CHUNK_CHARS) -> list[str]:
    """Pack paragraphs into chunks of at most ``limit`` chars, each led by ``heading``."""
    budget = limit - len(heading) - 1
    paragraphs: list[str] = []
    for line in lines:
        paragraphs.extend(_split_long_line(line, budget) if len(line) > budget else [line])

    chunks: list[str] = []
    current: list[str] = []
    size = 0
    for paragraph in paragraphs:
        if current and size + 1 + len(paragraph) > budget:
            chunks.append("\n".join([heading, *current]))
            current, size = [], 0
        current.append(paragraph)
        size += len(paragraph) + 1
    if current:
        chunks.append("\n".join([heading, *current]))
    return chunks


def build_chunks(text: str) -> list[tuple[str, dict[str, str]]]:
    """Return (chunk text, metadata) pairs for the whole act.

    Short recitals are grouped, so a chunk may hold several of them; other
    chunks never cross an article or annex boundary.
    """
    units = parse_units(text)
    chunks: list[tuple[str, dict[str, str]]] = []

    def metadata(section: str) -> dict[str, str]:
        return {"source": SOURCE_NAME, "section": section}

    recitals: list[Unit] = []

    def flush_recitals() -> None:
        if not recitals:
            return
        first = recitals[0].section.split()[-1]
        last = recitals[-1].section.split()[-1]
        section = f"Recital {first}" if first == last else f"Recitals {first}–{last}"
        lines = [line for unit in recitals for line in unit.lines]
        for chunk in _pack(section, lines):
            chunks.append((chunk, metadata(section)))
        recitals.clear()

    for unit in units:
        if unit.section.startswith("Recital "):
            # Group recitals while the group still fits one chunk (with room
            # for a "Recitals 10–12" heading); a long one is split by _pack.
            size = sum(len(line) + 1 for r in recitals for line in r.lines)
            if recitals and size + sum(len(line) + 1 for line in unit.lines) > MAX_CHUNK_CHARS - 20:
                flush_recitals()
            recitals.append(unit)
            continue
        flush_recitals()
        for chunk in _pack(unit.heading, unit.lines):
            chunks.append((chunk, metadata(unit.section)))
    flush_recitals()
    return chunks


def build_index(output: Path, chunks: list[tuple[str, dict[str, str]]], source_sha256: str) -> dict:
    """Embed ``chunks``, save the FAISS index to ``output`` and write its manifest."""
    from langchain_community.vectorstores import FAISS
    from langchain_core.documents import Document

    from app.modules.rag.embeddings import get_embeddings
    from app.modules.rag.shared_index import write_manifest

    documents = [Document(page_content=text, metadata=meta) for text, meta in chunks]
    store = FAISS.from_documents(documents, get_embeddings())

    staging = output.with_name(output.name + ".building")
    shutil.rmtree(staging, ignore_errors=True)
    store.save_local(str(staging))
    manifest = write_manifest(
        staging,
        source=SOURCE_NAME,
        source_file=SOURCE_FILE.name,
        source_sha256=source_sha256,
        chunks=len(documents),
        dimension=store.index.d,
    )
    shutil.rmtree(output, ignore_errors=True)
    staging.rename(output)
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--dry-run", action="store_true", help="print chunk stats, build nothing")
    args = parser.parse_args(argv)

    raw = SOURCE_FILE.read_bytes()
    chunks = build_chunks(raw.decode("utf-8"))
    sizes = sorted(len(text) for text, _ in chunks)
    print(
        f"{len(chunks)} chunks from {SOURCE_FILE.name}: "
        f"min {sizes[0]}, median {sizes[len(sizes) // 2]}, max {sizes[-1]} chars"
    )
    if args.dry_run:
        return 0

    started = time.perf_counter()
    manifest = build_index(args.output, chunks, hashlib.sha256(raw).hexdigest())
    size = sum(f.stat().st_size for f in args.output.iterdir())
    print(
        f"Saved {manifest['chunks']} chunks ({manifest['embedding_provider']}/"
        f"{manifest['embedding_model']}, {manifest['dimension']} dims) to {args.output} "
        f"in {time.perf_counter() - started:.1f}s, {size / 1024:.0f} KB"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
