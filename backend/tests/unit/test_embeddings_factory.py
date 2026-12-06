import sys
import types

import numpy as np
import pytest

from app.core.config import settings
from app.modules.rag import embeddings as embeddings_module


class FakeTextEmbedding:
    """Stands in for fastembed.TextEmbedding (no model download)."""

    def __init__(self, model_name):
        self.model_name = model_name
        self.calls = []

    def embed(self, documents):
        self.calls.append(list(documents))
        for text in documents:
            yield np.array([float(len(text)), 1.0], dtype=np.float32)


@pytest.fixture
def fake_fastembed(monkeypatch):
    module = types.ModuleType("fastembed")
    module.TextEmbedding = FakeTextEmbedding
    monkeypatch.setitem(sys.modules, "fastembed", module)
    embeddings_module.get_embeddings.cache_clear()
    yield
    embeddings_module.get_embeddings.cache_clear()


def test_huggingface_provider_returns_local_cpu_model(monkeypatch, fake_fastembed):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", "huggingface")
    monkeypatch.setattr(settings, "LOCAL_EMBEDDINGS_MODEL", "some/model")

    model = embeddings_module.get_embeddings()

    assert isinstance(model, embeddings_module.LocalEmbeddings)
    assert model._model.model_name == "some/model"


def test_local_embeddings_return_plain_float_lists(fake_fastembed):
    model = embeddings_module.LocalEmbeddings("some/model")

    documents = model.embed_documents(["ab", "abcd"])
    query = model.embed_query("abc")

    assert documents == [[2.0, 1.0], [4.0, 1.0]]
    assert query == [3.0, 1.0]
    assert all(type(value) is float for value in documents[0] + query)


def test_unknown_provider_is_rejected(monkeypatch):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", "nope")
    embeddings_module.get_embeddings.cache_clear()
    try:
        with pytest.raises(ValueError, match="Unknown embedding provider"):
            embeddings_module.get_embeddings()
    finally:
        embeddings_module.get_embeddings.cache_clear()
