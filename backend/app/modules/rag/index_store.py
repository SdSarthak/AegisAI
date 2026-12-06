"""Keep each user's RAG uploads and FAISS index in the database.

The hosted server's disk is not durable: Render's free plan wipes it whenever
the service sleeps. Uploaded files and the signed index files are therefore
also stored in the database, and ``ensure_user_index_local`` writes them back
to disk before a user's index is loaded. The restored files include
index.sig, so the usual signature check still runs on them.
"""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
import threading
from datetime import datetime
from pathlib import Path
from typing import Iterable

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.rag_document import RAGDocument
from app.models.rag_storage import RAGDocumentFile, RAGUserIndex

logger = logging.getLogger(__name__)

# Index file on disk -> column of RAGUserIndex that stores it.
INDEX_FILES = {
    "index.faiss": "index_faiss",
    "index.pkl": "index_pkl",
    "index.sig": "index_sig",
}

_user_locks: dict[int, threading.Lock] = {}
_user_locks_guard = threading.Lock()


def _user_lock(user_id: int) -> threading.Lock:
    with _user_locks_guard:
        return _user_locks.setdefault(user_id, threading.Lock())


def _index_dir(user_id: int) -> Path:
    from app.modules.rag.vector_store import _get_index_path

    return Path(_get_index_path(user_id))


def local_index_complete(user_id: int) -> bool:
    """Return True when every index file of the user is on local disk."""
    index_dir = _index_dir(user_id)
    return all((index_dir / name).is_file() for name in INDEX_FILES)


def store_document_file(db: Session, document: RAGDocument) -> None:
    """Save the bytes of an uploaded document in the database (no commit).

    ``document`` must already have an id, so flush the session first.
    """
    content = Path(document.storage_path).read_bytes()
    db.add(RAGDocumentFile(document_id=document.id, content=content))


def delete_document_file(db: Session, document_id: int) -> None:
    """Remove the stored bytes of a document (no commit).

    The foreign key cascades in PostgreSQL, but SQLite only enforces it when
    asked to, so the row is deleted explicitly.
    """
    db.query(RAGDocumentFile).filter(RAGDocumentFile.document_id == document_id).delete(
        synchronize_session=False
    )


def _inside_storage_dir(path: Path) -> bool:
    base = Path(settings.RAG_DOCUMENT_STORAGE_PATH).resolve()
    return path.resolve().is_relative_to(base)


def restore_document_files(db: Session, documents: Iterable[RAGDocument]) -> int:
    """Write back the stored bytes of any of these documents missing on disk.

    Returns how many files were written.
    """
    restored = 0
    for document in documents:
        path = Path(document.storage_path)
        if path.is_file():
            continue
        if not _inside_storage_dir(path):
            logger.warning(
                "Not restoring RAG document %s: %s is outside the storage folder.",
                document.id,
                path,
            )
            continue
        # Fetch only the bytes so the session does not keep every file in memory.
        content = (
            db.query(RAGDocumentFile.content)
            .filter(RAGDocumentFile.document_id == document.id)
            .scalar()
        )
        if content is None:
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = path.with_name(path.name + ".restoring")
        tmp_path.write_bytes(content)
        os.replace(tmp_path, path)
        restored += 1
    return restored


def save_user_index(db: Session, user_id: int) -> None:
    """Copy the user's index files from disk into the database (no commit).

    When the user no longer has an index on disk, the stored copy is removed.
    """
    from app.modules.rag.vector_store import _rag_index_lock

    index_dir = _index_dir(user_id)
    # Read under the index lock so a concurrent rebuild can't mix two versions.
    with _rag_index_lock:
        if all((index_dir / name).is_file() for name in INDEX_FILES):
            data = {column: (index_dir / name).read_bytes() for name, column in INDEX_FILES.items()}
        else:
            data = None

    rows = db.query(RAGUserIndex).filter(RAGUserIndex.user_id == user_id)
    if data is None:
        rows.delete(synchronize_session=False)
        return
    data["updated_at"] = datetime.utcnow()
    if not rows.update(data, synchronize_session=False):
        db.add(RAGUserIndex(user_id=user_id, **data))


def _write_index_files(user_id: int, files: dict[str, bytes]) -> None:
    from app.modules.rag.vector_store import _rag_index_lock

    index_dir = _index_dir(user_id)
    index_dir.parent.mkdir(parents=True, exist_ok=True)
    # Write next to the final folder, then swap it in whole.
    tmp_dir = Path(tempfile.mkdtemp(prefix=f".restore_user_{user_id}_", dir=index_dir.parent))
    try:
        for name, content in files.items():
            (tmp_dir / name).write_bytes(content)
        with _rag_index_lock:
            shutil.rmtree(index_dir, ignore_errors=True)
            os.replace(tmp_dir, index_dir)
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _rebuild_from_stored_files(db: Session, user_id: int) -> bool:
    from app.modules.rag.document_loader import load_documents_from_paths
    from app.modules.rag.vector_store import create_vector_store

    documents = (
        db.query(RAGDocument)
        .filter(RAGDocument.uploaded_by_id == user_id)
        .order_by(RAGDocument.id.asc())
        .all()
    )
    if not documents:
        return False
    restore_document_files(db, documents)
    paths = [doc.storage_path for doc in documents if os.path.exists(doc.storage_path)]
    if not paths:
        return False

    chunks = [
        chunk
        for chunk in load_documents_from_paths(paths)
        if getattr(chunk, "page_content", None) and chunk.page_content.strip()
    ]
    if not chunks:
        return False

    create_vector_store(chunks, user_id=user_id)
    save_user_index(db, user_id)
    db.commit()
    logger.info("Rebuilt the RAG index of user %s from %d stored files.", user_id, len(paths))
    return True


def _restore(db: Session, user_id: int) -> bool:
    stored = db.query(RAGUserIndex).filter(RAGUserIndex.user_id == user_id).first()
    if stored is not None:
        _write_index_files(
            user_id, {name: getattr(stored, column) for name, column in INDEX_FILES.items()}
        )
        logger.info("Restored the RAG index of user %s from the database.", user_id)
        return True
    return _rebuild_from_stored_files(db, user_id)


def ensure_user_index_local(db: Session | None, user_id: int | None) -> bool:
    """Make sure the user's index files are on local disk before loading them.

    If the local folder is missing or incomplete, the index is written back
    from the database, or rebuilt from the stored uploads when no index was
    saved. Returns False when there is nothing to restore (for example, the
    user has uploaded nothing); the caller then behaves as before.

    Without ``db``, a short-lived session is opened. With one, note that a
    rebuild commits it.
    """
    if user_id is None:
        return False
    if local_index_complete(user_id):
        return True

    with _user_lock(user_id):
        if local_index_complete(user_id):
            return True
        try:
            if db is not None:
                return _restore(db, user_id)
            from app.core.database import SessionLocal

            with SessionLocal() as session:
                return _restore(session, user_id)
        except Exception:
            logger.exception("Could not restore the RAG index of user %s.", user_id)
            return False
