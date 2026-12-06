"""Read-only regulation index that every user's questions search.

It is built into the Docker image by ``python -m scripts.build_shared_index``
from the texts in data/regulations/, so "Ask the regulation" works before a
user has uploaded anything. The image is built without the runtime
SECRET_KEY, so the files can't carry the HMAC that per-user indexes use.
Instead manifest.json records their SHA-256 hashes, and they are checked
before the pickle is loaded.

Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import threading
from pathlib import Path
from typing import Any

from app.core.config import settings

logger = logging.getLogger(__name__)

SHARED_INDEX_DIR = Path(__file__).resolve().parents[3] / "data" / "shared_index"
MANIFEST_FILE = "manifest.json"
INDEX_FILES = ("index.faiss", "index.pkl")

_lock = threading.Lock()
_cached: dict[str, Any] = {}


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(65536), b""):
            digest.update(block)
    return digest.hexdigest()


def embedding_model_name() -> str:
    """Name of the embedding model the app is configured to use."""
    provider = settings.EMBEDDING_PROVIDER
    if provider == "huggingface":
        return settings.LOCAL_EMBEDDINGS_MODEL
    if provider == "openai":
        return settings.OPENAI_EMBEDDING_MODEL
    return settings.EMBEDDINGS_MODEL


def write_manifest(index_dir: Path, **details: Any) -> dict[str, Any]:
    """Record the SHA-256 of each index file, plus how the index was built."""
    index_dir = Path(index_dir)
    manifest = {
        **details,
        "embedding_provider": settings.EMBEDDING_PROVIDER,
        "embedding_model": embedding_model_name(),
        "files": {name: _sha256(index_dir / name) for name in INDEX_FILES},
    }
    (index_dir / MANIFEST_FILE).write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def verify_manifest(index_dir: Path) -> bool:
    """Return True only if every index file matches the hash in manifest.json."""
    index_dir = Path(index_dir)
    try:
        manifest = json.loads((index_dir / MANIFEST_FILE).read_text())
        expected = manifest["files"]
    except (OSError, ValueError, KeyError, TypeError):
        logger.error("Shared regulation index at %s has no valid %s.", index_dir, MANIFEST_FILE)
        return False

    for name in INDEX_FILES:
        path = index_dir / name
        want = expected.get(name) if isinstance(expected, dict) else None
        if not isinstance(want, str) or not path.is_file():
            logger.error("Shared regulation index at %s is missing %s.", index_dir, name)
            return False
        if not hmac.compare_digest(_sha256(path), want):
            logger.error(
                "Shared regulation index file %s does not match its manifest hash; "
                "it will not be loaded.",
                path,
            )
            return False

    if (
        manifest.get("embedding_provider") != settings.EMBEDDING_PROVIDER
        or manifest.get("embedding_model") != embedding_model_name()
    ):
        logger.warning(
            "Shared regulation index was built with %s/%s but the app uses %s/%s; skipping it.",
            manifest.get("embedding_provider"),
            manifest.get("embedding_model"),
            settings.EMBEDDING_PROVIDER,
            embedding_model_name(),
        )
        return False
    return True


def shared_index_exists() -> bool:
    """True when the shared index files are present (not yet verified)."""
    return all((SHARED_INDEX_DIR / name).is_file() for name in (*INDEX_FILES, MANIFEST_FILE))


def load_shared_index() -> Any | None:
    """Return the shared FAISS store, or None when it is missing or fails its check.

    Loaded once per process; callers must treat it as read-only. A missing
    index (local development without the build script) is logged once.
    """
    index_dir = SHARED_INDEX_DIR
    key = str(index_dir)
    with _lock:
        if key in _cached:
            return _cached[key]

        store = None
        if not shared_index_exists():
            logger.info(
                "No shared regulation index at %s; questions use uploaded documents only. "
                "Build it with `python -m scripts.build_shared_index`.",
                index_dir,
            )
        elif verify_manifest(index_dir):
            try:
                from app.modules.rag.vector_store import _get_faiss_class, get_embeddings

                store = _get_faiss_class().load_local(
                    str(index_dir), get_embeddings(), allow_dangerous_deserialization=True
                )
            except Exception:
                logger.exception("Could not load the shared regulation index at %s", index_dir)
                store = None
        _cached[key] = store
        return store


def reset_shared_index_cache() -> None:
    """Forget the loaded index (tests, or after rebuilding it in place)."""
    with _lock:
        _cached.clear()
