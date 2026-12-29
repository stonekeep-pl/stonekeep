"""pesel i data urodzenia

Revision ID: 8b41e0a55c2e
Revises: 3f2a9c1d7b10
Create Date: 2026-02-03 14:02:09.660417

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '8b41e0a55c2e'
down_revision = '3f2a9c1d7b10'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('klienci', sa.Column('pesel', sa.String(length=11), nullable=True))
    op.add_column('klienci', sa.Column('data_urodzenia', sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column('klienci', 'data_urodzenia')
    op.drop_column('klienci', 'pesel')
