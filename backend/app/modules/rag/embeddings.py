"""Centralized embedding factory for AegisAI RAG pipeline.

Ensures the same embedding model is used for both document ingestion
and query processing, preventing embedding space incompatibility.
"""

from functools import lru_cache
from typing import List

from langchain_core.embeddings import Embeddings

from app.core.config import settings


class LocalEmbeddings(Embeddings):
    """Sentence-transformers model run on the CPU, inside the backend process.

    Needs no API key or separate server, so it suits free hosting where
    Ollama is not available and the LLM provider (e.g. Groq) has no
    embeddings endpoint.
    """

    def __init__(self, model_name: str):
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(model_name, device="cpu")

    def embed_documents(self, texts: List[str]) -> List[List[float]]:
        vectors = self._model.encode(
            list(texts), normalize_embeddings=True, convert_to_numpy=True
        )
        return vectors.tolist()

    def embed_query(self, text: str) -> List[float]:
        return self.embed_documents([text])[0]


@lru_cache(maxsize=1)
def get_embeddings():
    """Return the configured embeddings model based on settings."""
    provider = settings.EMBEDDING_PROVIDER

    if provider == "openai":
        from langchain_openai import OpenAIEmbeddings

        return OpenAIEmbeddings(
            model=settings.OPENAI_EMBEDDING_MODEL,
            openai_api_key=settings.OPENAI_API_KEY,
        )
    elif provider == "ollama":
        from langchain_ollama import OllamaEmbeddings

        base = settings.LLM_BASE_URL or "http://ollama:11434"
        if base.endswith("/v1"):
            base = base[:-3]
        return OllamaEmbeddings(model=settings.EMBEDDINGS_MODEL, base_url=base)
    elif provider == "huggingface":
        return LocalEmbeddings(settings.LOCAL_EMBEDDINGS_MODEL)
    else:
        raise ValueError(f"Unknown embedding provider: {provider}")
