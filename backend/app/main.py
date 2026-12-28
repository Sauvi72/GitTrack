import logging
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI
from app.core.security import get_current_teacher
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.database.session import engine, Base, SessionLocal
from app.models import Teacher, TrackingScope
from pwdlib import PasswordHash
from app.api.health import router as health_router
from app.api.auth import router as auth_router
from app.api.assistant import router as assistant_router
from app.api.students import router as students_router
from app.api.scopes import router as scopes_router
from app.api.sync import router as sync_router
from app.api.pull_requests import router as pull_requests_router
from app.api.dashboard import router as dashboard_router
from app.api.reports import router as reports_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)
logger = logging.getLogger("opentrack")

pwd_context = PasswordHash.recommended()


def seed_initial_data():
    """Seeds initial teacher and default global tracking scope if not present."""
    from sqlalchemy import text
    Base.metadata.create_all(bind=engine)
    # Existing Render installations may have been created with create_all, without
    # an Alembic version. Apply missing indexes once, without an ALTER on every wake.
    indexes = {
        "ix_students_active_created": "students (is_active, created_at DESC)",
        "ix_pr_updated_github": "pull_requests (updated_at_github)",
        "ix_pr_student_created_id": "pull_requests (student_id, created_at_github, id)",
        "ix_sync_logs_student_started": "sync_logs (student_id, started_at)",
    }
    with engine.begin() as conn:
        if engine.dialect.name == "postgresql":
            existing = set(conn.execute(text(
                "SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()"
            )).scalars())
            if "uq_sync_job_active" not in existing:
                conn.execute(text("ALTER TABLE sync_jobs DROP CONSTRAINT IF EXISTS uq_sync_job_student_type_status"))
                conn.execute(text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_job_active "
                    "ON sync_jobs (student_id, job_type) WHERE status IN ('pending', 'running')"
                ))
        else:
            existing = set(conn.execute(text("SELECT name FROM sqlite_master WHERE type = 'index'")).scalars())
        for name, columns in indexes.items():
            if name not in existing:
                conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {columns}"))

    db = SessionLocal()
    try:
        # Check teacher
        teacher = db.query(Teacher).filter(Teacher.email == settings.INITIAL_TEACHER_EMAIL).first()
        if not teacher:
            hashed_pwd = pwd_context.hash(settings.INITIAL_TEACHER_PASSWORD)
            new_teacher = Teacher(
                email=settings.INITIAL_TEACHER_EMAIL,
                hashed_password=hashed_pwd,
                full_name=settings.INITIAL_TEACHER_NAME,
                is_active=True
            )
            db.add(new_teacher)
            logger.info("Created initial teacher account: %s", settings.INITIAL_TEACHER_EMAIL)

        # Check default global scope
        global_scope = db.query(TrackingScope).filter(TrackingScope.scope_type == "global").first()
        if not global_scope:
            new_scope = TrackingScope(
                scope_type="global",
                scope_value="*",
                display_name="Global Public GitHub",
                is_active=True
            )
            db.add(new_scope)
            logger.info("Initialized default global tracking scope")

        db.commit()
    except Exception as e:
        db.rollback()
        logger.error("Failed to seed initial data: %s", e, exc_info=True)
        raise
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting OpenTrack API...")
    seed_initial_data()
    yield
    logger.info("Shutting down OpenTrack API...")


app = FastAPI(
    title=settings.APP_NAME,
    description="OpenTrack — GitHub Student Contribution Tracker REST API",
    version="1.0.0",
    lifespan=lifespan
)

# CORS Middleware
origins = settings.CORS_ORIGINS if isinstance(settings.CORS_ORIGINS, list) else [settings.CORS_ORIGINS]
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Base API routers
app.include_router(health_router, prefix="/api")
app.include_router(auth_router, prefix="/api")
for router in (students_router, scopes_router, sync_router, pull_requests_router, dashboard_router, reports_router,
               assistant_router):
    app.include_router(router, prefix="/api", dependencies=[Depends(get_current_teacher)])


@app.get("/")
def root():
    return {
        "message": "Welcome to OpenTrack API",
        "documentation": "/docs",
        "health": "/api/health"
    }
