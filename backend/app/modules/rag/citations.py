"""
Structured source citations for RAG answers.

Kept free of LangChain/LLM imports so the API layer can build citations
without loading the retrieval chain.

Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""
import os
import re
from typing import Any

_ARTICLE_RE = re.compile(r"(Article\s+\d+[a-z]?)", re.IGNORECASE)


def build_source_citation(doc: Any) -> dict[str, Any]:
    """Extract structured citation data from a LangChain document chunk.

    Returns a dict with filename, article, and paragraph keys
    as required by RAGQueryResponse sources field.
    """
    metadata = dict(getattr(doc, "metadata", {}) or {})

    raw_source = str(metadata.get("source", ""))
    filename = os.path.basename(raw_source) if raw_source else ""

    article = metadata.get("article") or metadata.get("article_number") or None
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
