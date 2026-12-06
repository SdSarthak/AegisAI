import sys
import types

import numpy as np
import pytest

from app.core.config import settings
from app.modules.rag import embeddings as embeddings_module


class FakeSentenceTransformer:
    """Stands in for sentence_transformers.SentenceTransformer (no download)."""

    def __init__(self, model_name, device=None):
        self.model_name = model_name
        self.device = device
        self.calls = []

    def encode(self, texts, normalize_embeddings=False, convert_to_numpy=False):
        self.calls.append(
            {"texts": texts, "normalize": normalize_embeddings, "numpy": convert_to_numpy}
        )
        return np.array([[float(len(t)), 1.0] for t in texts])


@pytest.fixture
def fake_sentence_transformers(monkeypatch):
    module = types.ModuleType("sentence_transformers")
    module.SentenceTransformer = FakeSentenceTransformer
    monkeypatch.setitem(sys.modules, "sentence_transformers", module)
    embeddings_module.get_embeddings.cache_clear()
    yield
    embeddings_module.get_embeddings.cache_clear()


def test_huggingface_provider_returns_local_cpu_model(monkeypatch, fake_sentence_transformers):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", "huggingface")
    monkeypatch.setattr(settings, "LOCAL_EMBEDDINGS_MODEL", "some/model")

    model = embeddings_module.get_embeddings()

    assert isinstance(model, embeddings_module.LocalEmbeddings)
    assert model._model.model_name == "some/model"
    assert model._model.device == "cpu"


def test_local_embeddings_return_plain_lists(fake_sentence_transformers):
    model = embeddings_module.LocalEmbeddings("some/model")

    assert model.embed_documents(["ab", "abcd"]) == [[2.0, 1.0], [4.0, 1.0]]
    assert model.embed_query("abc") == [3.0, 1.0]
    assert all(call["normalize"] and call["numpy"] for call in model._model.calls)


def test_unknown_provider_is_rejected(monkeypatch):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", "nope")
    embeddings_module.get_embeddings.cache_clear()
    try:
        with pytest.raises(ValueError, match="Unknown embedding provider"):
            embeddings_module.get_embeddings()
    finally:
        embeddings_module.get_embeddings.cache_clear()
