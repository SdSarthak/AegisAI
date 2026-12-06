"""add_guard_settings_table

Revision ID: 9fc6a9143d44
Revises: c8f2d3e4a5b6
Create Date: 2026-12-06 12:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '9fc6a9143d44'
down_revision: Union[str, Sequence[str], None] = 'c8f2d3e4a5b6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Databases set up by the app's create_all() may have the table already
    if sa.inspect(op.get_bind()).has_table('guard_settings'):
        return
    op.create_table(
        'guard_settings',
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('sanitization_level', sa.String(length=10), nullable=False),
        sa.Column('malicious_threshold', sa.Float(), nullable=False),
        sa.Column('suspicious_threshold', sa.Float(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('user_id'),
    )


def downgrade() -> None:
    op.drop_table('guard_settings')
