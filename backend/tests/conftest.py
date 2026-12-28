import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.main import app
from app.database.session import Base, get_db
from app.models import Teacher, TrackingScope
from pwdlib import PasswordHash

# In-memory SQLite database for testing
TEST_DATABASE_URL = "sqlite:///:memory:"

engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

pwd_context = PasswordHash.recommended()


@pytest.fixture(scope="session", autouse=True)
def setup_test_db():
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    # Seed test teacher
    test_teacher = Teacher(
        email="test_teacher@opentrack.edu",
        hashed_password=pwd_context.hash("TestPass123!"),
        full_name="Dr. Test Teacher",
        is_active=True
    )
    db.add(test_teacher)
    test_scope = TrackingScope(
        scope_type="global",
        scope_value="*",
        display_name="Global Public GitHub",
        is_active=True
    )
    db.add(test_scope)
    db.commit()
    db.close()
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture
def db_session():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture
def anonymous_client(db_session, monkeypatch):
    from app.services.dashboard_cache import invalidate_dashboard
    invalidate_dashboard()
    monkeypatch.setattr("app.main.seed_initial_data", lambda: None)
    monkeypatch.setattr("app.api.sync.SessionLocal", TestingSessionLocal)
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def client(anonymous_client):
    from app.core.security import create_access_token
    token = create_access_token({"sub": "test_teacher@opentrack.edu"})
    anonymous_client.headers["Authorization"] = f"Bearer {token}"
    return anonymous_client
