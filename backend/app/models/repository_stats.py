from sqlalchemy import Column, DateTime, Integer, String

from app.database.session import Base


class RepositoryStats(Base):
    """Public GitHub metadata shared across students, keyed by lowercase owner/repo."""
    __tablename__ = "repository_stats"

    full_name = Column(String(255), primary_key=True)
    stars = Column(Integer, nullable=True)
    checked_at = Column(DateTime, nullable=False)
