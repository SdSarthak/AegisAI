"""RAG uploads and indexes survive a wiped disk; deploy migrations run per case."""

import io
import os
import shutil
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.security import get_current_user
from app.main import app
from app.models.rag_document import RAGDocument
from app.models.rag_storage import RAGDocumentFile, RAGUserIndex
from app.modules.rag import index_store, vector_store

BACKEND_DIR = Path(__file__).resolve().parents[1]
USER_ID = 4242


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "FAISS_INDEX_BASE_PATH", str(tmp_path / "faiss_data"))
    monkeypatch.setattr(settings, "RAG_DOCUMENT_STORAGE_PATH", str(tmp_path / "rag_documents"))
    monkeypatch.setattr(settings, "FAISS_INDEX_SIGNING_KEY", "test-signing-key")
    vector_store._vector_store_cache.clear()
    yield
    vector_store._vector_store_cache.clear()


def _index_dir(user_id=USER_ID) -> Path:
    return Path(vector_store._get_index_path(user_id))


def _write_signed_index(user_id=USER_ID, faiss=b"faiss-bytes", pkl=b"pickle-bytes"):
    index_dir = _index_dir(user_id)
    index_dir.mkdir(parents=True, exist_ok=True)
    (index_dir / "index.faiss").write_bytes(faiss)
    (index_dir / "index.pkl").write_bytes(pkl)
    vector_store._write_integrity_hash(str(index_dir))
    return index_dir


def test_index_is_restored_from_the_database_after_the_disk_is_wiped(db_session):
    index_dir = _write_signed_index()
    original = {name: (index_dir / name).read_bytes() for name in index_store.INDEX_FILES}
    index_store.save_user_index(db_session, USER_ID)
    db_session.flush()

    shutil.rmtree(index_dir)
    assert index_store.ensure_user_index_local(db_session, USER_ID) is True

    assert {name: (index_dir / name).read_bytes() for name in original} == original
    # The restored signature still has to verify.
    assert vector_store._verify_index_integrity(str(index_dir)) is True


def test_incomplete_local_index_is_replaced(db_session):
    index_dir = _write_signed_index()
    index_store.save_user_index(db_session, USER_ID)
    db_session.flush()

    (index_dir / "index.sig").unlink()
    assert index_store.ensure_user_index_local(db_session, USER_ID) is True
    assert vector_store._verify_index_integrity(str(index_dir)) is True


def test_user_without_uploads_has_nothing_to_restore(db_session):
    assert index_store.ensure_user_index_local(db_session, USER_ID) is False
    assert index_store.ensure_user_index_local(db_session, None) is False
    assert not _index_dir().exists()


def test_saving_without_a_local_index_removes_the_stored_copy(db_session):
    index_dir = _write_signed_index()
    index_store.save_user_index(db_session, USER_ID)
    db_session.flush()
    assert db_session.get(RAGUserIndex, USER_ID) is not None

    shutil.rmtree(index_dir)
    index_store.save_user_index(db_session, USER_ID)
    db_session.expire_all()
    assert db_session.get(RAGUserIndex, USER_ID) is None


def test_index_is_rebuilt_from_stored_files_when_no_index_was_saved(db_session):
    storage_path = Path(settings.RAG_DOCUMENT_STORAGE_PATH) / "abc_policy.pdf"
    document = RAGDocument(
        filename="abc_policy.pdf",
        original_filename="policy.pdf",
        storage_path=str(storage_path),
        file_size_bytes=4,
        uploaded_by_id=USER_ID,
    )
    db_session.add(document)
    db_session.flush()
    db_session.add(RAGDocumentFile(document_id=document.id, content=b"%PDF"))
    db_session.flush()

    chunk = MagicMock(page_content="regulatory text")

    def fake_create(chunks, user_id=None):
        assert chunks == [chunk]
        _write_signed_index(user_id)

    with patch("app.modules.rag.document_loader.load_documents_from_paths", return_value=[chunk]) as load, \
         patch.object(vector_store, "create_vector_store", side_effect=fake_create):
        assert index_store.ensure_user_index_local(db_session, USER_ID) is True

    load.assert_called_once_with([str(storage_path)])
    assert storage_path.read_bytes() == b"%PDF"
    assert db_session.get(RAGUserIndex, USER_ID) is not None


def test_load_vector_store_restores_a_wiped_index(db_session, monkeypatch):
    _write_signed_index()
    index_store.save_user_index(db_session, USER_ID)
    db_session.commit()
    shutil.rmtree(_index_dir())

    # The load path opens its own session.
    monkeypatch.setattr("app.core.database.SessionLocal", lambda: db_session)
    faiss_cls = MagicMock()
    faiss_cls.load_local.return_value = "store"
    with patch.object(vector_store, "_get_faiss_class", return_value=faiss_cls), \
         patch.object(vector_store, "get_embeddings", return_value=MagicMock()):
        assert vector_store.load_vector_store(user_id=USER_ID) == "store"
    assert (_index_dir() / "index.sig").is_file()


def test_load_vector_store_without_uploads_still_raises_not_found(db_session, monkeypatch):
    monkeypatch.setattr("app.core.database.SessionLocal", lambda: db_session)
    with pytest.raises(FileNotFoundError):
        vector_store.load_vector_store(user_id=USER_ID)


# ---------------------------------------------------------------------------
# Ingest and delete keep the database copies in step
# ---------------------------------------------------------------------------

def _rag_user():
    user = MagicMock()
    user.id = USER_ID
    user.email = "test@example.com"
    return user


def _upload(name, content=b"%PDF-1.4 fake"):
    return ("files", (name, io.BytesIO(content), "application/pdf"))


def test_ingest_and_delete_keep_files_in_the_database(client):
    session = next(app.dependency_overrides[get_db]())
    app.dependency_overrides[get_current_user] = _rag_user
    chunk = MagicMock(page_content="regulatory text", metadata={})

    def fake_create(chunks, user_id=None):
        _write_signed_index(user_id)

    try:
        with patch("app.api.v1.rag.load_documents_from_paths", return_value=[chunk]), \
             patch("app.api.v1.rag.create_vector_store", side_effect=fake_create) as create:
            response = client.post(
                "/api/v1/rag/ingest",
                files=[_upload("keep.pdf", b"%PDF keep"), _upload("drop.pdf", b"%PDF drop")],
            )
            assert response.status_code == 200, response.text

            documents = {doc.original_filename: doc for doc in session.query(RAGDocument).all()}
            keep, drop = documents["keep.pdf"], documents["drop.pdf"]
            assert session.get(RAGDocumentFile, keep.id).content == b"%PDF keep"
            stored_index = session.get(RAGUserIndex, USER_ID)
            assert stored_index.index_faiss == b"faiss-bytes"

            # The server slept: its disk lost the uploads.
            os.remove(keep.storage_path)
            os.remove(drop.storage_path)
            keep_path = keep.storage_path
            drop_id = drop.id

            create.reset_mock()
            response = client.delete(f"/api/v1/rag/documents/{drop_id}")
            assert response.status_code == 200, response.text
            assert response.json()["index_rebuilt"] is True

        # The remaining upload was written back before the index was rebuilt.
        assert Path(keep_path).read_bytes() == b"%PDF keep"
        create.assert_called_once()
        assert session.get(RAGDocumentFile, drop_id) is None
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def test_deleting_the_last_document_removes_the_stored_index(client):
    session = next(app.dependency_overrides[get_db]())
    app.dependency_overrides[get_current_user] = _rag_user
    chunk = MagicMock(page_content="regulatory text", metadata={})

    try:
        with patch("app.api.v1.rag.load_documents_from_paths", return_value=[chunk]), \
             patch("app.api.v1.rag.create_vector_store",
                   side_effect=lambda chunks, user_id=None: _write_signed_index(user_id)):
            response = client.post("/api/v1/rag/ingest", files=[_upload("only.pdf")])
            assert response.status_code == 200, response.text
            document = session.query(RAGDocument).one()

            response = client.delete(f"/api/v1/rag/documents/{document.id}")
            assert response.status_code == 200, response.text

        session.expire_all()
        assert session.get(RAGUserIndex, USER_ID) is None
        assert not _index_dir().exists()
    finally:
        app.dependency_overrides.pop(get_current_user, None)


# ---------------------------------------------------------------------------
# scripts/migrate.py
# ---------------------------------------------------------------------------

NEW_TABLES = {"rag_document_files", "rag_user_indexes"}


def _alembic_config() -> Config:
    # No ini file: alembic's logging setup would disable the app's loggers.
    config = Config()
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return config


def _head() -> str:
    from alembic.script import ScriptDirectory

    script = ScriptDirectory.from_config(_alembic_config())
    head = script.get_current_head()
    # The storage tables' migration must be on the path to head.
    assert "b7e1c2d3f4a5" in {rev.revision for rev in script.iterate_revisions(head, "base")}
    return head


def _version(engine) -> str:
    with engine.connect() as connection:
        return connection.execute(text("SELECT version_num FROM alembic_version")).scalar_one()


@pytest.fixture
def migrate_db(tmp_path, monkeypatch):
    url = f"sqlite:///{(tmp_path / 'migrate.db').as_posix()}"
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    engine = create_engine(url)
    yield engine
    engine.dispose()


def test_migrate_stamps_and_upgrades_a_create_all_database(migrate_db):
    from scripts.migrate import migrate

    legacy_tables = [t for t in Base.metadata.sorted_tables if t.name not in NEW_TABLES]
    Base.metadata.create_all(bind=migrate_db, tables=legacy_tables)

    assert migrate(_alembic_config()) == "legacy"
    assert _version(migrate_db) == _head()
    assert NEW_TABLES <= set(inspect(migrate_db).get_table_names())

    # Later deploys just upgrade.
    assert migrate(_alembic_config()) == "upgraded"
    assert _version(migrate_db) == _head()


def test_migrate_builds_an_empty_database(migrate_db):
    from scripts.migrate import migrate

    assert migrate(_alembic_config()) == "created"
    assert _version(migrate_db) == _head()
    tables = set(inspect(migrate_db).get_table_names())
    assert {"users", "rag_documents"} | NEW_TABLES <= tables
