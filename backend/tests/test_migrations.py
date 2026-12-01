"""Structural checks for the Alembic migration graph.

New migrations must chain from the current head; two migrations sharing a
parent leave `alembic upgrade head` with several heads and break upgrades.
"""
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _script_directory() -> ScriptDirectory:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return ScriptDirectory.from_config(config)


def test_every_migration_declares_a_revision():
    scripts = list(_script_directory().walk_revisions())
    version_files = [
        path
        for path in (BACKEND_DIR / "alembic" / "versions").glob("*.py")
        if path.name != "__init__.py"
    ]
    assert len(scripts) == len(version_files)


def test_migrations_have_a_single_head():
    heads = _script_directory().get_heads()
    assert len(heads) == 1, (
        f"Alembic has {len(heads)} heads {heads}; set down_revision of the new "
        "migration to the current head or add a merge migration."
    )
