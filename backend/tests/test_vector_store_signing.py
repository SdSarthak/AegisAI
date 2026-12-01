"""FAISS index signing: tampered or unsigned indexes must never be unpickled (#1490)."""

from unittest.mock import MagicMock, patch

import pytest

from app.modules.rag import vector_store


def _make_index(path, faiss=b"faiss-bytes", pkl=b"pickle-bytes"):
    path.mkdir(parents=True, exist_ok=True)
    (path / "index.faiss").write_bytes(faiss)
    (path / "index.pkl").write_bytes(pkl)
    return path


@pytest.fixture(autouse=True)
def signing_key(monkeypatch):
    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_SIGNING_KEY", "test-signing-key")
    vector_store._vector_store_cache.clear()
    yield
    vector_store._vector_store_cache.clear()


def test_signed_index_verifies(tmp_path):
    index = _make_index(tmp_path / "idx")
    vector_store._write_integrity_hash(str(index))

    assert (index / "index.sig").is_file()
    assert vector_store._verify_index_integrity(str(index)) is True


@pytest.mark.parametrize("tampered", ["index.faiss", "index.pkl"])
def test_modified_index_file_fails_verification(tmp_path, tampered):
    index = _make_index(tmp_path / "idx")
    vector_store._write_integrity_hash(str(index))

    (index / tampered).write_bytes(b"attacker-controlled")

    assert vector_store._verify_index_integrity(str(index)) is False


def test_unsigned_index_is_rejected(tmp_path):
    index = _make_index(tmp_path / "idx")

    assert vector_store._verify_index_integrity(str(index)) is False


def test_legacy_sha256_only_index_is_rejected(tmp_path):
    index = _make_index(tmp_path / "idx")
    (index / "index.sha256").write_text("0" * 64)

    assert vector_store._verify_index_integrity(str(index)) is False


def test_signing_replaces_legacy_hash_file(tmp_path):
    index = _make_index(tmp_path / "idx")
    (index / "index.sha256").write_text("0" * 64)

    vector_store._write_integrity_hash(str(index))

    assert not (index / "index.sha256").exists()


def test_signature_from_another_key_is_rejected(tmp_path, monkeypatch):
    index = _make_index(tmp_path / "idx")
    vector_store._write_integrity_hash(str(index))

    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_SIGNING_KEY", "a-different-key")

    assert vector_store._verify_index_integrity(str(index)) is False


def test_index_missing_pickle_cannot_be_signed(tmp_path):
    index = tmp_path / "idx"
    index.mkdir()
    (index / "index.faiss").write_bytes(b"faiss-bytes")

    vector_store._write_integrity_hash(str(index))

    assert not (index / "index.sig").exists()
    assert vector_store._verify_index_integrity(str(index)) is False


def test_load_vector_store_refuses_unsigned_index_without_unpickling(tmp_path, monkeypatch):
    index = _make_index(tmp_path / "idx")
    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_PATH", str(index))
    faiss_cls = MagicMock()

    with patch.object(vector_store, "_get_faiss_class", return_value=faiss_cls), \
         patch.object(vector_store, "get_embeddings", return_value=MagicMock()):
        with pytest.raises(RuntimeError, match="signature check"):
            vector_store.load_vector_store()

    faiss_cls.load_local.assert_not_called()


def test_load_vector_store_loads_signed_index(tmp_path, monkeypatch):
    index = _make_index(tmp_path / "idx")
    vector_store._write_integrity_hash(str(index))
    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_PATH", str(index))
    faiss_cls = MagicMock()
    faiss_cls.load_local.return_value = "store"

    with patch.object(vector_store, "_get_faiss_class", return_value=faiss_cls), \
         patch.object(vector_store, "get_embeddings", return_value=MagicMock()):
        assert vector_store.load_vector_store() == "store"


def test_find_index_dirs_includes_per_user_indexes(tmp_path, monkeypatch):
    global_index = _make_index(tmp_path / "global")
    base = tmp_path / "per-user"
    user_index = _make_index(base / "user_7")
    (base / "user_8").mkdir(parents=True)  # no index files
    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_PATH", str(global_index))
    monkeypatch.setattr(vector_store.settings, "FAISS_INDEX_BASE_PATH", str(base))

    assert vector_store.find_index_dirs() == [global_index, user_index]
