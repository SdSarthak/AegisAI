import time

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base
from sqlalchemy.pool import StaticPool
from app.core.config import settings
from app.core.telemetry import DB_QUERY_LATENCY


def _engine_kwargs(database_url: str) -> dict:
    """create_engine() options for the configured database."""
    if database_url.startswith("sqlite"):
        # SQLite connections are shared across FastAPI's worker threads.
        kwargs = {"connect_args": {"check_same_thread": False}}
        if database_url in {"sqlite:///:memory:", "sqlite://"}:
            kwargs["poolclass"] = StaticPool
        return kwargs
    # Hosted PostgreSQL (Neon, for example) suspends after a few idle minutes
    # and drops open connections. Test each pooled connection before use and
    # replace ones older than 5 minutes, so the first request after a quiet
    # spell does not fail.
    return {"pool_pre_ping": True, "pool_recycle": 300}


engine = create_engine(settings.DATABASE_URL, **_engine_kwargs(settings.DATABASE_URL))
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


# -------------------------------------------------------------------
# SQLAlchemy query instrumentation
# -------------------------------------------------------------------
@event.listens_for(engine, "before_cursor_execute")
def _before_cursor_execute(
    conn, cursor, statement, parameters, context, executemany,
):
    conn._query_start = time.perf_counter()


@event.listens_for(engine, "after_cursor_execute")
def _after_cursor_execute(
    conn, cursor, statement, parameters, context, executemany,
):
    duration = time.perf_counter() - conn._query_start
    operation = statement.split(None, 1)[0].lower() if statement else "unknown"
    DB_QUERY_LATENCY.labels(operation=operation).observe(duration)

Base = declarative_base()


def get_db():
    """Dependency for getting database sessions."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
