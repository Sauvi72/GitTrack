"""Add sync_jobs table and student performance indexes

Revision ID: a1b2c3d4e5f6
Revises: 0e6bcac3fe0c
Create Date: 2026-11-28 22:30:00.000000

Additive migration only. Does NOT modify or delete existing data.
Safe to apply on a fresh Neon PostgreSQL database.
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = 'a1b2c3d4e5f6'
down_revision: Union[str, Sequence[str], None] = '0e6bcac3fe0c'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # ── 1. New sync_jobs table ────────────────────────────────────────────────
    op.create_table(
        'sync_jobs',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('student_id', sa.Integer(), nullable=False),
        sa.Column('job_type', sa.String(length=30), nullable=False, server_default='incremental_sync'),
        sa.Column('priority', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('status', sa.String(length=20), nullable=False, server_default='pending'),
        sa.Column('attempts', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('last_error', sa.Text(), nullable=True),
        sa.Column('available_at', sa.DateTime(), nullable=False),
        sa.Column('locked_until', sa.DateTime(), nullable=True),
        sa.Column('locked_by', sa.String(length=100), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('completed_at', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['student_id'], ['students.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('student_id', 'job_type', 'status',
                            name='uq_sync_job_student_type_status'),
    )
    op.create_index('ix_sync_jobs_id', 'sync_jobs', ['id'])
    op.create_index('ix_sync_jobs_student_id', 'sync_jobs', ['student_id'])
    op.create_index('ix_sync_jobs_status', 'sync_jobs', ['status'])
    op.create_index('ix_sync_jobs_priority', 'sync_jobs', ['priority'])
    op.create_index(
        'ix_sync_jobs_status_priority',
        'sync_jobs',
        ['status', 'priority', 'available_at'],
    )

    # ── 2. New index on students for fast paginated listing ───────────────────
    op.create_index(
        'ix_students_active_created',
        'students',
        ['is_active', sa.text('created_at DESC')],
        postgresql_using='btree',
    )

    # ── 3. New index on pull_requests.updated_at_github (used by incremental sync) ─
    op.create_index(
        'ix_pr_updated_github',
        'pull_requests',
        ['updated_at_github'],
    )


def downgrade() -> None:
    op.drop_index('ix_pr_updated_github', table_name='pull_requests')
    op.drop_index('ix_students_active_created', table_name='students')
    op.drop_index('ix_sync_jobs_status_priority', table_name='sync_jobs')
    op.drop_index('ix_sync_jobs_priority', table_name='sync_jobs')
    op.drop_index('ix_sync_jobs_status', table_name='sync_jobs')
    op.drop_index('ix_sync_jobs_student_id', table_name='sync_jobs')
    op.drop_index('ix_sync_jobs_id', table_name='sync_jobs')
    op.drop_table('sync_jobs')
