"""Tests for the shared regulation index that every user's questions search."""

from __future__ import annotations

import hashlib
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from langchain_core.documents import Document
from langchain_core.embeddings import Embeddings

from app.modules.rag import retrieval_chain, shared_index
from app.modules.rag.citations import build_source_citation, source_label
from app.modules.rag.retrieval_chain import (
    MergedRetriever,
    retriever_for_stores,
    stores_for_user,
)
from scripts.build_shared_index import MAX_CHUNK_CHARS, SOURCE_NAME, build_chunks


class _HashEmbeddings(Embeddings):
    """Deterministic bag-of-words embedding: same words, same vector."""

    dim = 32

    def _embed(self, text: str) -> list[float]:
        vector = [0.0] * self.dim
        for word in text.lower().split():
            vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % self.dim] += 1.0
        return vector

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self._embed(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._embed(text)


@pytest.fixture
def shared_dir(tmp_path, monkeypatch):
    """Point the shared index at an empty temp dir and clear the process cache."""
    index_dir = tmp_path / "shared_index"
    index_dir.mkdir()
    monkeypatch.setattr(shared_index, "SHARED_INDEX_DIR", index_dir)
    shared_index.reset_shared_index_cache()
    yield index_dir
    shared_index.reset_shared_index_cache()


def _no_user_index(user_id=None):
    raise FileNotFoundError(f"FAISS index not found for user {user_id}")


def _build_real_shared_index(index_dir) -> _HashEmbeddings:
    pytest.importorskip("faiss")
    from langchain_community.vectorstores import FAISS

    embeddings = _HashEmbeddings()
    docs = [
        Document(
            page_content="Article 6 – Classification rules for high-risk AI systems",
            metadata={"source": SOURCE_NAME, "section": "Article 6"},
        ),
        Document(
            page_content="Article 5 – Prohibited AI practices such as social scoring",
            metadata={"source": SOURCE_NAME, "section": "Article 5"},
        ),
        Document(
            page_content="Annex III – High-risk AI systems referred to in Article 6(2)",
            metadata={"source": SOURCE_NAME, "section": "Annex III"},
        ),
    ]
    FAISS.from_documents(docs, embeddings).save_local(str(index_dir))
    shared_index.write_manifest(index_dir, chunks=len(docs))
    return embeddings


def test_user_without_index_gets_shared_documents(shared_dir):
    embeddings = _build_real_shared_index(shared_dir)

    with patch.object(retrieval_chain, "load_vector_store", side_effect=_no_user_index), patch(
        "app.modules.rag.vector_store.get_embeddings", return_value=embeddings
    ):
        stores = stores_for_user(user_id=42)
        docs = retriever_for_stores(stores, k=2).invoke("prohibited social scoring practices")

    assert len(stores) == 1
    assert docs, "a user with no uploads should still get regulation chunks"
    assert docs[0].metadata["section"] == "Article 5"
    assert all(doc.metadata["source"] == SOURCE_NAME for doc in docs)


def test_shared_index_is_loaded_once(shared_dir):
    embeddings = _build_real_shared_index(shared_dir)

    with patch("app.modules.rag.vector_store.get_embeddings", return_value=embeddings):
        first = shared_index.load_shared_index()
        second = shared_index.load_shared_index()

    assert first is not None
    assert first is second


def test_manifest_rejects_tampered_file(shared_dir):
    (shared_dir / "index.faiss").write_bytes(b"faiss bytes")
    (shared_dir / "index.pkl").write_bytes(b"pickle bytes")
    shared_index.write_manifest(shared_dir)
    assert shared_index.verify_manifest(shared_dir)

    (shared_dir / "index.pkl").write_bytes(b"pickle bytes, swapped")

    assert not shared_index.verify_manifest(shared_dir)
    with patch("app.modules.rag.vector_store._get_faiss_class") as faiss_cls:
        assert shared_index.load_shared_index() is None
    faiss_cls.assert_not_called()  # the pickle is never deserialised


def test_manifest_rejects_index_built_with_another_model(shared_dir, monkeypatch):
    (shared_dir / "index.faiss").write_bytes(b"faiss bytes")
    (shared_dir / "index.pkl").write_bytes(b"pickle bytes")
    shared_index.write_manifest(shared_dir)

    monkeypatch.setattr(shared_index.settings, "EMBEDDING_PROVIDER", "openai")

    assert not shared_index.verify_manifest(shared_dir)


def test_missing_shared_index_keeps_the_old_error(shared_dir):
    with patch.object(retrieval_chain, "load_vector_store", side_effect=_no_user_index):
        with pytest.raises(FileNotFoundError):
            stores_for_user(user_id=1)


def test_user_index_comes_first_and_shared_is_added(shared_dir):
    user_store = object()
    shared_store = object()
    with patch.object(retrieval_chain, "load_vector_store", return_value=user_store), patch.object(
        retrieval_chain, "load_shared_index", return_value=shared_store
    ):
        assert stores_for_user(user_id=1) == [user_store, shared_store]


class _FakeStore:
    def __init__(self, scored):
        self.scored = scored
        self.embedding_function = _HashEmbeddings()
        self.calls = 0

    def similarity_search_with_score_by_vector(self, vector, k=4):
        self.calls += 1
        return self.scored[:k]


def test_merged_retriever_orders_by_distance_across_indexes():
    upload = _FakeStore([(Document(page_content="upload close"), 0.2), (Document(page_content="upload far"), 1.5)])
    shared = _FakeStore([(Document(page_content="act closest"), 0.1), (Document(page_content="act mid"), 0.9)])

    docs = MergedRetriever(stores=[upload, shared], k=3).invoke("question")

    assert [doc.page_content for doc in docs] == ["act closest", "upload close", "act mid"]


def test_merged_retriever_skips_an_index_that_fails():
    class _Broken(_FakeStore):
        def similarity_search_with_score_by_vector(self, vector, k=4):
            raise AssertionError("dimension mismatch")

    shared = _FakeStore([(Document(page_content="act"), 0.3)])
    docs = MergedRetriever(stores=[_Broken([]), shared], k=5).invoke("question")

    assert [doc.page_content for doc in docs] == ["act"]


def test_citations_show_the_uploaded_file_name():
    upload = SimpleNamespace(
        page_content="Article 9 risk management",
        metadata={"source": "rag_documents/0123456789abcdef0123456789abcdef_GDPR guide.pdf", "page": 3},
    )
    citation = build_source_citation(upload)
    assert citation["filename"] == "GDPR guide.pdf"
    assert source_label(upload.metadata) == "GDPR guide.pdf"

    windows_path = {"source": r"C:\data\rag\0123456789abcdef0123456789abcdef_policy.pdf"}
    assert source_label(windows_path) == "policy.pdf"


def test_citations_for_the_shared_regulation_keep_the_full_name():
    doc = SimpleNamespace(
        page_content="Article 6 – Classification rules",
        metadata={"source": SOURCE_NAME, "section": "Article 6"},
    )
    citation = build_source_citation(doc)
    assert citation["filename"] == SOURCE_NAME
    assert citation["article"] == "Article 6"
    assert source_label(doc.metadata) == f"{SOURCE_NAME}, Article 6"


def test_chunker_keeps_article_boundaries():
    long_paragraph = " ".join(f"Sentence {i} about obligations." for i in range(120))
    text = "\n".join(
        [
            "Source: test header",
            "REGULATION (EU) 2024/1689 OF THE EUROPEAN PARLIAMENT AND OF THE COUNCIL",
            "Whereas:",
            "(1) First recital.",
            "(2) Second recital.",
            "HAVE ADOPTED THIS REGULATION:",
            "CHAPTER I",
            "GENERAL PROVISIONS",
            "Article 1",
            "Subject matter",
            "1. Short article.",
            "Article 2",
            "Scope",
            long_paragraph,
            "ANNEX III",
            "High-risk AI systems referred to in Article 6(2)",
            "1. Biometrics.",
        ]
    )

    chunks = build_chunks(text)
    sections = [meta["section"] for _, meta in chunks]

    assert sections[0] == "Preamble"
    assert "Recitals 1–2" in sections
    assert sections.count("Article 1") == 1
    assert sections.count("Article 2") > 1  # long article split
    assert sections[-1] == "Annex III"
    for chunk_text, meta in chunks:
        assert len(chunk_text) <= MAX_CHUNK_CHARS
        assert meta["source"] == SOURCE_NAME
    article_2 = [t for t, m in chunks if m["section"] == "Article 2"]
    assert all(t.startswith("Article 2 – Scope") for t in article_2)
    assert not any("GENERAL PROVISIONS" in t for t, _ in chunks)


def test_rag_health_reports_available_with_shared_index(client, shared_dir, monkeypatch):
    for name in ("index.faiss", "index.pkl", "manifest.json"):
        (shared_dir / name).write_bytes(b"x")
    monkeypatch.setattr("app.api.v1.rag.settings.LLM_API_KEY", "key")

    body = client.get("/api/v1/rag/health").json()

    assert body["status"] == "available"
    assert body["shared_index"] is True


def test_rag_health_unavailable_without_llm(client, shared_dir, monkeypatch):
    for name in ("index.faiss", "index.pkl", "manifest.json"):
        (shared_dir / name).write_bytes(b"x")
    monkeypatch.setattr("app.api.v1.rag.settings.LLM_API_KEY", "")

    body = client.get("/api/v1/rag/health").json()

    assert body["status"] == "unavailable"
    assert body["llm_configured"] is False
