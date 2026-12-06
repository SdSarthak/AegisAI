"""add_rag_storage_tables

Keeps RAG uploads and per-user FAISS index files in the database, because
the hosted server's disk is wiped when it sleeps.

Revision ID: b7e1c2d3f4a5
Revises: 94e531067ebb
Create Date: 2026-12-06 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "b7e1c2d3f4a5"
down_revision: Union[str, None] = "94e531067ebb"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Databases set up by the app's create_all() may have these tables already.
    inspector = sa.inspect(op.get_bind())

    if not inspector.has_table("rag_document_files"):
        op.create_table(
            "rag_document_files",
            sa.Column("document_id", sa.Integer(), nullable=False),
            sa.Column("content", sa.LargeBinary(), nullable=False),
            sa.ForeignKeyConstraint(
                ["document_id"], ["rag_documents.id"], ondelete="CASCADE"
            ),
            sa.PrimaryKeyConstraint("document_id"),
        )

    if not inspector.has_table("rag_user_indexes"):
        op.create_table(
            "rag_user_indexes",
            sa.Column("user_id", sa.Integer(), autoincrement=False, nullable=False),
            sa.Column("index_faiss", sa.LargeBinary(), nullable=False),
            sa.Column("index_pkl", sa.LargeBinary(), nullable=False),
            sa.Column("index_sig", sa.LargeBinary(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.PrimaryKeyConstraint("user_id"),
        )


def downgrade() -> None:
    op.drop_table("rag_user_indexes")
    op.drop_table("rag_document_files")
