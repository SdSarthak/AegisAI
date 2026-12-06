"""Bring the database schema up to date. Run from backend/ before the server:

    python -m scripts.migrate

Older deploys built the schema with Base.metadata.create_all() and never ran
Alembic, so those databases have no alembic_version table. The migrations
also have no baseline for the core tables, so they can't build a database
from nothing. This script handles three cases:

- empty database: create every table, then stamp it at head;
- tables but no alembic_version (made by create_all): stamp it at the
  revision that schema matches, then upgrade to head;
- otherwise: upgrade to head.

It uses DATABASE_URL from the app settings, as alembic/env.py does.
"""

from __future__ import annotations

import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import create_engine, inspect

import app.models  # noqa: F401  registers every table on Base.metadata
from app.core.config import settings
from app.core.database import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]

# The schema create_all() produced before deploys ran migrations.
LEGACY_REVISION = "94e531067ebb"

# Any of these means the app's tables are already there.
CORE_TABLES = ("users", "ai_systems", "rag_documents")


def alembic_config() -> Config:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return config


def migrate(config: Config | None = None) -> str:
    """Migrate the database and return which case applied."""
    config = config or alembic_config()
    engine = create_engine(settings.DATABASE_URL)
    try:
        with engine.connect() as connection:
            versioned = bool(MigrationContext.configure(connection).get_current_heads())
            has_core_tables = any(inspect(connection).has_table(name) for name in CORE_TABLES)

        if versioned:
            command.upgrade(config, "head")
            return "upgraded"
        if not has_core_tables:
            Base.metadata.create_all(bind=engine)
            command.stamp(config, "head")
            return "created"
        command.stamp(config, LEGACY_REVISION)
        command.upgrade(config, "head")
        return "legacy"
    finally:
        engine.dispose()


def main() -> int:
    outcome = migrate()
    messages = {
        "upgraded": "Database upgraded to the latest migration.",
        "created": "Empty database: created all tables and stamped the latest migration.",
        "legacy": (
            f"Database without migration history: stamped {LEGACY_REVISION}, "
            "then upgraded to the latest migration."
        ),
    }
    print(messages[outcome], flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
