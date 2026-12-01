"""schema initial

Revision ID: 20555303d403
Revises:
Create Date: 2026-11-28 15:46:03.513003

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "20555303d403"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "album",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column(
            "match",
            sa.Enum("all", "any", name="album_match", native_enum=False, create_constraint=True, length=16),
            server_default="all",
            nullable=False,
        ),
        sa.Column("date_from", sa.Date(), nullable=True),
        sa.Column("date_to", sa.Date(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("(CURRENT_TIMESTAMP)"), nullable=False),
        sa.CheckConstraint(
            "date_from IS NULL OR date_to IS NULL OR date_from <= date_to", name=op.f("ck_album_period_order")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_album")),
        sa.UniqueConstraint("name", name=op.f("uq_album_name")),
    )
    op.create_table(
        "folder",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("parent_id", sa.Integer(), nullable=True),
        sa.Column("rel_path", sa.String(length=1024), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.ForeignKeyConstraint(
            ["parent_id"], ["folder.id"], name=op.f("fk_folder_parent_id_folder"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_folder")),
        sa.UniqueConstraint("rel_path", name=op.f("uq_folder_rel_path")),
    )
    with op.batch_alter_table("folder", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_folder_parent_id"), ["parent_id"], unique=False)

    op.create_table(
        "tag",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column(
            "category",
            sa.Enum(
                "theme", "place", "person", name="tag_category", native_enum=False, create_constraint=True, length=16
            ),
            server_default="theme",
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_tag")),
        sa.UniqueConstraint("category", "name", name="uq_tag_category_name"),
    )
    op.create_table(
        "album_tag",
        sa.Column("album_id", sa.Integer(), nullable=False),
        sa.Column("tag_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["album_id"], ["album.id"], name=op.f("fk_album_tag_album_id_album"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["tag_id"], ["tag.id"], name=op.f("fk_album_tag_tag_id_tag"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("album_id", "tag_id", name=op.f("pk_album_tag")),
    )
    with op.batch_alter_table("album_tag", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_album_tag_tag_id"), ["tag_id"], unique=False)

    op.create_table(
        "photo",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("uid", sa.String(length=16), nullable=False),
        sa.Column("rel_path", sa.String(length=1024), nullable=False),
        sa.Column("folder_id", sa.Integer(), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("mtime_ns", sa.BigInteger(), nullable=False),
        sa.Column("sidecar_mtime_ns", sa.BigInteger(), nullable=True),
        sa.Column("raw_path", sa.String(length=1024), nullable=True),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("taken_at", sa.DateTime(), nullable=True),
        sa.Column("year", sa.Integer(), nullable=True),
        sa.Column("month", sa.Integer(), nullable=True),
        sa.Column(
            "date_precision",
            sa.Enum(
                "year",
                "month",
                "day",
                "time",
                name="date_precision",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            nullable=True,
        ),
        sa.Column(
            "date_source",
            sa.Enum(
                "exif",
                "path",
                "manual",
                "unknown",
                name="date_source",
                native_enum=False,
                create_constraint=True,
                length=16,
            ),
            server_default="unknown",
            nullable=False,
        ),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("place", sa.String(length=255), nullable=True),
        sa.Column("lat", sa.Float(), nullable=True),
        sa.Column("lon", sa.Float(), nullable=True),
        sa.Column("search_text", sa.Text(), nullable=True),
        sa.Column("indexed_at", sa.DateTime(), server_default=sa.text("(CURRENT_TIMESTAMP)"), nullable=False),
        sa.CheckConstraint(
            "(year IS NULL AND date_precision IS NULL AND taken_at IS NULL)"
            " OR (year IS NOT NULL AND date_precision IS NOT NULL AND taken_at IS NOT NULL)",
            name=op.f("ck_photo_date_consistent"),
        ),
        sa.CheckConstraint("month IS NULL OR (month >= 1 AND month <= 12)", name=op.f("ck_photo_month_range")),
        sa.CheckConstraint("month IS NULL OR year IS NOT NULL", name=op.f("ck_photo_month_needs_year")),
        sa.ForeignKeyConstraint(
            ["folder_id"], ["folder.id"], name=op.f("fk_photo_folder_id_folder"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_photo")),
        sa.UniqueConstraint("rel_path", name=op.f("uq_photo_rel_path")),
        sa.UniqueConstraint("uid", name=op.f("uq_photo_uid")),
    )
    with op.batch_alter_table("photo", schema=None) as batch_op:
        batch_op.create_index("ix_photo_folder_taken_at", ["folder_id", "taken_at"], unique=False)
        batch_op.create_index("ix_photo_taken_at_id", ["taken_at", "id"], unique=False)
        batch_op.create_index("ix_photo_year_month", ["year", "month"], unique=False)

    op.create_table(
        "favorite",
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.text("(CURRENT_TIMESTAMP)"), nullable=False),
        sa.ForeignKeyConstraint(
            ["photo_id"], ["photo.id"], name=op.f("fk_favorite_photo_id_photo"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("photo_id", name=op.f("pk_favorite")),
    )
    op.create_table(
        "photo_tag",
        sa.Column("photo_id", sa.Integer(), nullable=False),
        sa.Column("tag_id", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["photo_id"], ["photo.id"], name=op.f("fk_photo_tag_photo_id_photo"), ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["tag_id"], ["tag.id"], name=op.f("fk_photo_tag_tag_id_tag"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("photo_id", "tag_id", name=op.f("pk_photo_tag")),
    )
    with op.batch_alter_table("photo_tag", schema=None) as batch_op:
        batch_op.create_index("ix_photo_tag_tag_id_photo_id", ["tag_id", "photo_id"], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table("photo_tag", schema=None) as batch_op:
        batch_op.drop_index("ix_photo_tag_tag_id_photo_id")

    op.drop_table("photo_tag")
    op.drop_table("favorite")
    with op.batch_alter_table("photo", schema=None) as batch_op:
        batch_op.drop_index("ix_photo_year_month")
        batch_op.drop_index("ix_photo_taken_at_id")
        batch_op.drop_index("ix_photo_folder_taken_at")

    op.drop_table("photo")
    with op.batch_alter_table("album_tag", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_album_tag_tag_id"))

    op.drop_table("album_tag")
    op.drop_table("tag")
    with op.batch_alter_table("folder", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_folder_parent_id"))

    op.drop_table("folder")
    op.drop_table("album")
