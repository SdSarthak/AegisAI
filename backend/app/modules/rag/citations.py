"""
Structured source citations for RAG answers.

Kept free of LangChain/LLM imports so the API layer can build citations
without loading the retrieval chain.

Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""
import re
from typing import Any

_ARTICLE_RE = re.compile(r"(Article\s+\d+[a-z]?)", re.IGNORECASE)
# Uploads are stored as "<uuid4 hex>_<original name>".
_STORED_PREFIX_RE = re.compile(r"^[0-9a-f]{32}_")
_FILE_EXTENSION_RE = re.compile(r"\.[A-Za-z0-9]{1,5}$")


def source_display_name(raw_source: str) -> str:
    """Name to show for a chunk's source.

    An uploaded file loses its folder and storage prefix, so the user sees
    the name they uploaded. Other sources, such as the bundled
    "EU AI Act (Regulation (EU) 2024/1689)", are not paths and are kept as is.
    """
    if not raw_source or not _FILE_EXTENSION_RE.search(raw_source):
        return raw_source
    name = re.split(r"[\\/]", raw_source)[-1]
    return _STORED_PREFIX_RE.sub("", name)


def source_label(metadata: dict[str, Any] | None) -> str:
    """Citation label: the display name, plus the section for the shared regulation text."""
    metadata = metadata or {}
    name = source_display_name(str(metadata.get("source", "")))
    section = metadata.get("section")
    return f"{name}, {section}" if name and section else name


def build_source_citation(doc: Any) -> dict[str, Any]:
    """Extract structured citation data from a LangChain document chunk.

    Returns a dict with filename, article, and paragraph keys
    as required by RAGQueryResponse sources field.
    """
    metadata = dict(getattr(doc, "metadata", {}) or {})

    filename = source_display_name(str(metadata.get("source", "")))

    article = (
        metadata.get("article")
        or metadata.get("article_number")
        or metadata.get("section")
        or None
    )
    paragraph = metadata.get("paragraph") or metadata.get("paragraph_number") or None

    if not article:
        content_preview = str(getattr(doc, "page_content", ""))[:300]
        article_match = _ARTICLE_RE.search(content_preview)
        if article_match:
            article = article_match.group(1)

    citation: dict[str, Any] = {"filename": filename}
    if article:
        citation["article"] = str(article)
    if paragraph is not None:
        try:
            citation["paragraph"] = int(paragraph)
        except (ValueError, TypeError):
            citation["paragraph"] = paragraph

    return citation
