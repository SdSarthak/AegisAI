import importlib
import sys
from unittest.mock import MagicMock, patch


def _reload_mlflow():
    """Reload ml_flow module with a fake mlflow injected."""
    fake_mlflow = MagicMock()
    with patch.dict(sys.modules, {"mlflow": fake_mlflow}):
        ml_flow = importlib.import_module("app.modules.rag.ml_flow")
        ml_flow = importlib.reload(ml_flow)
    return ml_flow, fake_mlflow


def _mock_run_ctx():
    """Return a mock run context manager."""
    mock_run = MagicMock()
    mock_run.__enter__.return_value = mock_run
    mock_run.__exit__.return_value = None
    return mock_run


def test_log_query_records_rag_metrics():
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", return_value=mock_run),
        patch.object(fake_mlflow, "log_param") as mock_log_param,
        patch.object(fake_mlflow, "log_metric") as mock_log_metric,
        patch.object(fake_mlflow, "log_text") as mock_log_text,
    ):
        ml_flow.log_query(
            question="What does the EU AI Act require?",
            answer="Maintain technical documentation.",
            sources=["eu_ai_act.pdf", "iso_42001.pdf"],
            latency_ms=125.5,
        )

    import hashlib

    params = {call.args[0]: call.args[1] for call in mock_log_param.call_args_list}
    assert params == {
        "question_hash": hashlib.sha256(b"What does the EU AI Act require?").hexdigest(),
        "question_length": 32,
        "answer_hash": hashlib.sha256(b"Maintain technical documentation.").hexdigest(),
    }
    mock_log_metric.assert_any_call("answer_length", 33)
    mock_log_metric.assert_any_call("source_count", 2)
    mock_log_metric.assert_any_call("response_latency_ms", 125.5)
    mock_log_metric.assert_any_call("cache_hit", 0.0)
    mock_log_metric.assert_any_call("cache_exact_hit", 0.0)
    mock_log_metric.assert_any_call("cache_semantic_hit", 0.0)
    # The answer text is never stored as an artifact.
    mock_log_text.assert_not_called()


def test_log_query_exact_cache_hit():
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", return_value=mock_run),
        patch.object(fake_mlflow, "log_metric") as mock_log_metric,
        patch.object(fake_mlflow, "log_text"),
    ):
        ml_flow.log_query(
            question="Test question",
            answer="Cached answer.",
            sources=["doc.pdf"],
            latency_ms=10.0,
            cache_hit=True,
            cache_type="exact",
        )

    mock_log_metric.assert_any_call("cache_hit", 1.0)
    mock_log_metric.assert_any_call("cache_exact_hit", 1.0)
    mock_log_metric.assert_any_call("cache_semantic_hit", 0.0)


def test_log_query_semantic_cache_hit():
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", return_value=mock_run),
        patch.object(fake_mlflow, "log_metric") as mock_log_metric,
        patch.object(fake_mlflow, "log_text"),
    ):
        ml_flow.log_query(
            question="Test question",
            answer="Cached answer.",
            sources=["doc.pdf"],
            latency_ms=10.0,
            cache_hit=True,
            cache_type="semantic",
        )

    mock_log_metric.assert_any_call("cache_hit", 1.0)
    mock_log_metric.assert_any_call("cache_exact_hit", 0.0)
    mock_log_metric.assert_any_call("cache_semantic_hit", 1.0)


def test_log_query_empty_sources():
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", return_value=mock_run),
        patch.object(fake_mlflow, "log_metric") as mock_log_metric,
        patch.object(fake_mlflow, "log_text"),
    ):
        ml_flow.log_query(
            question="Test question",
            answer="Answer.",
            sources=[],
            latency_ms=50.0,
        )

    mock_log_metric.assert_any_call("source_count", 0)


def test_log_query_mlflow_failure_is_silent():
    """MLflow errors should be caught and logged as warnings, not raised."""
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    fake_mlflow.start_run.side_effect = RuntimeError("MLflow connection failed")

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", side_effect=RuntimeError("MLflow connection failed")),
    ):
        # Should not raise
        ml_flow.log_query(
            question="Test question",
            answer="Answer.",
            sources=["doc.pdf"],
            latency_ms=50.0,
        )


def test_log_query_never_logs_raw_text():
    """Neither the question nor the answer text may reach MLflow (#1717)."""
    ml_flow, fake_mlflow = _reload_mlflow()
    mock_run = _mock_run_ctx()

    question = "Confidential: does our CV screener for ACME count as high-risk?"
    answer = "Yes, under Annex III point 4(a)."

    with (
        patch.object(ml_flow.settings, "MLFLOW_TRACKING_URI", ""),
        patch.object(fake_mlflow, "start_run", return_value=mock_run),
        patch.object(fake_mlflow, "log_param") as mock_log_param,
        patch.object(fake_mlflow, "log_text") as mock_log_text,
    ):
        ml_flow.log_query(question=question, answer=answer, sources=[], latency_ms=10.0)

    logged_values = [str(call.args[1]) for call in mock_log_param.call_args_list]
    assert all("ACME" not in value and "Annex" not in value for value in logged_values)
    mock_log_text.assert_not_called()
