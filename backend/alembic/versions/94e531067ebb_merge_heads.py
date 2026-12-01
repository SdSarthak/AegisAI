"""merge migration heads

Joins the three branches that diverged after 9f2b7c6a1d3e so that
`alembic upgrade head` has a single target again.

Revision ID: 94e531067ebb
Revises: a1b2c3d4e5f6, d4e5f6a7b8c9, 4d8e9f0a1b2c
Create Date: 2026-12-01 00:00:00.000000
"""
from typing import Sequence, Union

# revision identifiers, used by Alembic.
revision: str = "94e531067ebb"
down_revision: Union[str, Sequence[str], None] = (
    "a1b2c3d4e5f6",
    "d4e5f6a7b8c9",
    "4d8e9f0a1b2c",
)
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
