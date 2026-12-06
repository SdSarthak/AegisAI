from sqlalchemy.pool import StaticPool

from app.core.database import _engine_kwargs


def test_postgres_connections_are_checked_and_recycled():
    """Neon drops idle connections; a stale one must not fail a request."""
    kwargs = _engine_kwargs("postgresql://user:secret@db.example.com/aegis")
    assert kwargs["pool_pre_ping"] is True
    assert kwargs["pool_recycle"] == 300
    assert "connect_args" not in kwargs


def test_sqlite_options_are_unchanged():
    assert _engine_kwargs("sqlite:///./aegis.db") == {
        "connect_args": {"check_same_thread": False}
    }
    memory = _engine_kwargs("sqlite:///:memory:")
    assert memory["poolclass"] is StaticPool
    assert memory["connect_args"] == {"check_same_thread": False}
