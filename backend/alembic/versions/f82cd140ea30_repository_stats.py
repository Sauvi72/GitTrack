"""Cache public repository star counts for comparisons."""
from alembic import op
import sqlalchemy as sa

revision = "f82cd140ea30"
down_revision = "c4d8bfa12021"
branch_labels = None
depends_on = None


def upgrade():
    if not sa.inspect(op.get_bind()).has_table("repository_stats"):
        op.create_table(
            "repository_stats",
            sa.Column("full_name", sa.String(255), primary_key=True),
            sa.Column("stars", sa.Integer(), nullable=True),
            sa.Column("checked_at", sa.DateTime(), nullable=False),
        )


def downgrade():
    op.drop_table("repository_stats")
