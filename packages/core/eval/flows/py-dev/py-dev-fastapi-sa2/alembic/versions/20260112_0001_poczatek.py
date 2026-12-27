"""poczatek

Revision ID: 3f2a9c1d7b10
Revises:
Create Date: 2026-01-12 10:21:44.118203

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = '3f2a9c1d7b10'
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'klienci',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('imie', sa.String(length=80), nullable=False),
        sa.Column('nazwisko', sa.String(length=120), nullable=False),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column('telefon', sa.String(length=20), nullable=True),
        sa.Column('aktywny', sa.Boolean(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('email'),
    )
    op.create_table(
        'zamowienia',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('klient_id', sa.Integer(), nullable=False),
        sa.Column('nr_zamowienia', sa.String(length=20), nullable=False),
        sa.Column('status', sa.String(length=20), nullable=False),
        sa.Column('kwota', sa.Numeric(precision=10, scale=2), nullable=False),
        sa.Column('ulica', sa.String(length=160), nullable=False),
        sa.Column('miasto', sa.String(length=80), nullable=False),
        sa.Column('kod_pocztowy', sa.String(length=6), nullable=False),
        sa.ForeignKeyConstraint(['klient_id'], ['klienci.id']),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('nr_zamowienia'),
    )


def downgrade() -> None:
    op.drop_table('zamowienia')
    op.drop_table('klienci')
