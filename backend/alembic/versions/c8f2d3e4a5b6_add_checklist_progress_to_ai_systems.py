"""add checklist_progress to ai_systems

Revision ID: c8f2d3e4a5b6
Revises: b7e1c2d3f4a5
Create Date: 2026-12-06 12:00:00.000000

"""

from alembic import op
import sqlalchemy as sa


revision = "c8f2d3e4a5b6"
down_revision = "b7e1c2d3f4a5"
branch_labels = None
depends_on = None


def _has_column(table: str, column: str) -> bool:
    inspector = sa.inspect(op.get_bind())
    if table not in inspector.get_table_names():
        return False
    return any(col["name"] == column for col in inspector.get_columns(table))


def upgrade() -> None:
    # The app also creates missing tables at startup, so the column may exist
    # already; and with no ai_systems table, create_all() adds it with the column.
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("ai_systems") and not _has_column("ai_systems", "checklist_progress"):
        op.add_column("ai_systems", sa.Column("checklist_progress", sa.JSON(), nullable=True))


def downgrade() -> None:
    if _has_column("ai_systems", "checklist_progress"):
        op.drop_column("ai_systems", "checklist_progress")
