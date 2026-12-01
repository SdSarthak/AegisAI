"""
MLflow tracking helpers for RAG queries.
Copyright (C) 2024 Sarthak Doshi (github.com/SdSarthak)
SPDX-License-Identifier: AGPL-3.0-only

Each call to log_query() opens a new MLflow run and records:
  - Params : question text
  - Metrics: answer_length (chars), source_count, response_latency_ms
  - Artifact: answer text saved as answer.txt

To view the MLflow UI locally:
  1. Set MLFLOW_TRACKING_URI in backend/.env (see .env.example).
     Leave it empty to use the default local ./mlruns directory.
  2. Run:  mlflow ui --port 5001
  3. Open: http://localhost:5001
"""

import hashlib
import logging

import mlflow

from app.core.config import settings

logger = logging.getLogger(__name__)


def log_query(
    question: str,
    answer: str,
    sources: list,
    latency_ms: float = 0.0,
    cache_hit: bool = False,
    cache_type: str | None = None,
) -> None:
    """
    Log a single RAG query as an MLflow run.

    Args:
        question:    The user's question text.
        answer:      The generated answer text.
        sources:     List of source document identifiers used to ground the answer.
        latency_ms:  End-to-end response latency in milliseconds.
        cache_hit:   Whether the answer was served from either cache level.
        cache_type:  ``exact`` or ``semantic`` for a cache hit.
    """
    tracking_uri = settings.MLFLOW_TRACKING_URI or ""
    if tracking_uri:
        mlflow.set_tracking_uri(tracking_uri)

    try:
        with mlflow.start_run(run_name="rag_query"):
            # Hashes and lengths only, never the raw question or answer
            # (consistent with how RAG queries are stored elsewhere).
            mlflow.log_param("question_hash", hashlib.sha256(question.encode("utf-8")).hexdigest())
            mlflow.log_param("question_length", len(question))
            mlflow.log_param("answer_hash", hashlib.sha256(answer.encode("utf-8")).hexdigest())

            # Metrics
            mlflow.log_metric("answer_length", len(answer))
            mlflow.log_metric("source_count", len(sources))
            mlflow.log_metric("response_latency_ms", latency_ms)
            mlflow.log_metric("cache_hit", 1.0 if cache_hit else 0.0)
            mlflow.log_metric(
                "cache_exact_hit", 1.0 if cache_type == "exact" else 0.0
            )
            mlflow.log_metric(
                "cache_semantic_hit", 1.0 if cache_type == "semantic" else 0.0
            )

    except Exception as exc:
        # MLflow tracking is non-critical — log and continue
        logger.warning("MLflow logging failed: %s", exc)
