"""Index paged history and make sync job uniqueness apply only to active jobs."""
from alembic import op
import sqlalchemy as sa

revision = 'c4d8bfa12021'
down_revision = 'a1b2c3d4e5f6'
branch_labels = None
depends_on = None


def upgrade():
    old = "uq_sync_job_student_type_status"
    if any(item["name"] == old for item in sa.inspect(op.get_bind()).get_unique_constraints("sync_jobs")):
        with op.batch_alter_table("sync_jobs") as table:
            table.drop_constraint(old, type_="unique")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_job_active ON sync_jobs "
               "(student_id, job_type) WHERE status IN ('pending', 'running')")
    op.execute("CREATE INDEX IF NOT EXISTS ix_pr_student_created_id ON pull_requests "
               "(student_id, created_at_github, id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_sync_logs_student_started ON sync_logs "
               "(student_id, started_at)")


def downgrade():
    # Restoring the old constraint would reject valid repeated completed jobs.
    op.drop_index("ix_sync_logs_student_started", table_name="sync_logs")
    op.drop_index("ix_pr_student_created_id", table_name="pull_requests")
