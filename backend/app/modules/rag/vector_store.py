"""FAISS vector store creation and persistence.

Changed: Merged upstream Ollama embeddings with lazy, patchable FAISS loading.
Why: Docker RAG should use the configured local embedding model while tests
must still be able to monkeypatch ``app.modules.rag.vector_store.FAISS``.
Addresses: Import-time provider failures, broken mocks, and partial index writes.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Any

from app.core.config import settings

try:
    from langchain_community.vectorstores import FAISS
except ImportError:  # pragma: no cover - exercised only when optional provider is absent
    FAISS = None

logger = logging.getLogger(__name__)
_rag_index_lock = threading.Lock()
_vector_store_cache: dict[int | None, Any] = {}
_vector_store_cache_lock = threading.Lock()


def _get_faiss_class() -> Any:
    """Return the configured FAISS vector store class."""
    global FAISS
    if FAISS is None:
        from langchain_community.vectorstores import FAISS as LangChainFAISS

        FAISS = LangChainFAISS
    return FAISS


def get_embeddings() -> Any:
    """Return the configured embeddings model from the shared factory."""
    from app.modules.rag.embeddings import get_embeddings as _get_embeddings

    return _get_embeddings()


def _get_index_path(user_id: int | None = None) -> str:
    """Return the FAISS index path, scoped to a user when provided."""
    if user_id is not None:
        return os.path.join(settings.FAISS_INDEX_BASE_PATH, f"user_{user_id}")
    return settings.FAISS_INDEX_PATH


# Loading a LangChain FAISS index unpickles index.pkl, so both files must be
# authenticated before they are read. The signature is an HMAC keyed by a
# server-side secret: someone who can write to the index directory cannot
# produce a valid signature for files they modified.
_SIGNATURE_FILE = "index.sig"
_LEGACY_HASH_FILE = "index.sha256"
_SIGNED_FILES = ("index.faiss", "index.pkl")


def _signing_key() -> bytes:
    """Derive the index signing key from configuration."""
    secret = settings.FAISS_INDEX_SIGNING_KEY or settings.SECRET_KEY
    return hmac.new(
        secret.encode("utf-8"), b"aegisai:faiss-index-signature:v1", hashlib.sha256
    ).digest()


def _compute_index_signature(index_dir: str) -> str:
    """Return the HMAC-SHA256 signature over index.faiss and index.pkl ('' if either is missing)."""
    mac = hmac.new(_signing_key(), digestmod=hashlib.sha256)
    for name in _SIGNED_FILES:
        path = Path(index_dir) / name
        if not path.is_file():
            return ""
        file_hash = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(65536), b""):
                file_hash.update(chunk)
        mac.update(name.encode("utf-8") + b"\0" + file_hash.digest())
    return mac.hexdigest()


def _write_integrity_hash(index_dir: str) -> None:
    """Sign the FAISS index files in ``index_dir`` (replaces any legacy hash file)."""
    signature = _compute_index_signature(index_dir)
    if not signature:
        logger.warning("Cannot sign FAISS index at %s: index files are missing.", index_dir)
        return
    Path(index_dir, _SIGNATURE_FILE).write_text(signature)
    Path(index_dir, _LEGACY_HASH_FILE).unlink(missing_ok=True)


def _verify_index_integrity(index_dir: str) -> bool:
    """Return True only if the index files carry a valid signature.

    Unsigned indexes (including ones written before signatures existed) are
    rejected: their pickle could have been replaced. Re-ingest the documents,
    or sign trusted files with ``python -m scripts.sign_faiss_indexes``.
    """
    signature_file = Path(index_dir, _SIGNATURE_FILE)
    if not signature_file.is_file():
        logger.error(
            "FAISS index at %s is not signed (%s missing) and will not be loaded. "
            "Re-ingest the documents, or if you trust these files run "
            "`python -m scripts.sign_faiss_indexes`.",
            index_dir,
            _SIGNATURE_FILE,
        )
        return False

    expected = signature_file.read_text().strip()
    actual = _compute_index_signature(index_dir)
    if not actual or not hmac.compare_digest(actual, expected):
        logger.error(
            "FAISS index signature check FAILED at %s. The files were modified "
            "or the signing key changed; the index will not be loaded.",
            index_dir,
        )
        return False
    return True


def create_vector_store(documents: list[Any], user_id: int | None = None) -> Any:
    """
    Build a FAISS index from LangChain Document objects and persist it to disk.

    Args:
        documents: Loaded and chunked LangChain Document objects.
        user_id: Optional user ID for tenant-isolated index storage.

    Returns:
        The populated FAISS vector store.
    """
    index_path = _get_index_path(user_id)
    os.makedirs(index_path, exist_ok=True)
    embeddings = get_embeddings()
    faiss_cls = _get_faiss_class()
    vector_store = faiss_cls.from_documents(documents, embeddings)

    with _rag_index_lock:
        tmp_dir = tempfile.mkdtemp(prefix="faiss_")

        try:
            vector_store.save_local(tmp_dir)

            faiss_cls.load_local(
                tmp_dir,
                embeddings,
                allow_dangerous_deserialization=True,
            )

            if os.path.exists(index_path):
                shutil.rmtree(index_path, ignore_errors=True)

            shutil.copytree(tmp_dir, index_path)
            if not os.path.exists(os.path.join(index_path, "index.faiss")):
                shutil.rmtree(index_path, ignore_errors=True)
                os.makedirs(index_path, exist_ok=True)
                vector_store.save_local(index_path)
                faiss_cls.load_local(
                    index_path,
                    embeddings,
                    allow_dangerous_deserialization=True,
                )

            _write_integrity_hash(index_path)

        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    with _vector_store_cache_lock:
        _vector_store_cache[user_id] = vector_store

    return vector_store


def load_vector_store(user_id: int | None = None) -> Any:
    """
    Load a FAISS index, reusing the in-process cached instance when available.

    Reingestion (``create_vector_store``) refreshes the cache for the same
    ``user_id``, so callers always see the latest index without paying the
    disk read and deserialization cost on every query.

    Args:
        user_id: Optional user ID for tenant-isolated index loading.

    Raises:
        FileNotFoundError: if the index has not been created yet.
    """
    with _vector_store_cache_lock:
        cached = _vector_store_cache.get(user_id)
    if cached is not None:
        return cached

    index_path = _get_index_path(user_id)
    if user_id is not None:
        # The local disk may have been wiped; bring the index back from the database.
        from app.modules.rag.index_store import ensure_user_index_local

        ensure_user_index_local(None, user_id)
    if not os.path.exists(index_path):
        raise FileNotFoundError(
            f"FAISS index not found at '{index_path}'. "
            "The RAG module requires regulatory documents to be ingested first. "
            "Please contact your administrator or check the documentation for setup instructions."
        )

    if not _verify_index_integrity(index_path):
        raise RuntimeError(
            "The FAISS index failed its signature check and was not loaded. "
            "Re-ingest the documents to rebuild it."
        )

    embeddings = get_embeddings()
    faiss_cls = _get_faiss_class()
    vector_store = faiss_cls.load_local(
        index_path, embeddings, allow_dangerous_deserialization=True
    )

    with _vector_store_cache_lock:
        _vector_store_cache[user_id] = vector_store

    return vector_store


def forget_vector_store(user_id: int | None = None) -> None:
    """Drop the cached index of a user whose index was removed from disk."""
    with _vector_store_cache_lock:
        _vector_store_cache.pop(user_id, None)


def check_index_exists(user_id: int | None = None) -> bool:
    """Check if FAISS index exists on disk for the given user (or globally).

    A user's index is first restored from the database if the disk lost it.
    """
    if user_id is not None:
        from app.modules.rag.index_store import ensure_user_index_local

        ensure_user_index_local(None, user_id)
    return os.path.exists(_get_index_path(user_id))


def validate_embedding_consistency(user_id: int | None = None) -> None:
    """Validate that the existing FAISS index dimension matches the current embedding model."""
    index_path = _get_index_path(user_id)
    if not os.path.exists(index_path):
        return

    if not _verify_index_integrity(index_path):
        logger.warning("Skipping embedding consistency check for unverified index at %s", index_path)
        return

    try:
        faiss_cls = _get_faiss_class()
        embeddings = get_embeddings()
        test_vector = embeddings.embed_query("dimension probe")
        model_dim = len(test_vector)

        store = faiss_cls.load_local(
            index_path,
            embeddings,
            allow_dangerous_deserialization=True,
        )
        index_dim = store.index.d
        if index_dim != model_dim:
            logger.warning(
                "FAISS index dimension (%d) doesn't match embedding model dimension (%d). "
                "Reingest documents with the current embedding model.",
                index_dim,
                model_dim,
            )
    except Exception as exc:
        logger.warning("Could not validate embedding consistency: %s", exc)


def find_index_dirs() -> list[Path]:
    """Return every on-disk FAISS index directory (global and per-user)."""
    candidates = [Path(settings.FAISS_INDEX_PATH)]
    base = Path(settings.FAISS_INDEX_BASE_PATH)
    if base.is_dir():
        candidates.extend(sorted(p for p in base.glob("user_*") if p.is_dir()))
    return [p for p in candidates if (p / "index.faiss").is_file()]


def validate_vector_store_security() -> None:
    """Log an error for every FAISS index that is unsigned and therefore won't load."""
    for index_path in find_index_dirs():
        if not (index_path / _SIGNATURE_FILE).is_file():
            logger.error(
                "FAISS index at %s is not signed and will not be loaded. Re-ingest its "
                "documents, or if you trust the files run `python -m scripts.sign_faiss_indexes`.",
                index_path,
            )
