import os
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./fixflow.db")

# Engine configuration varies by dialect
if DATABASE_URL.startswith("postgresql"):
    # PostgreSQL configuration (Production)
    # Using pg8000 as it's a pure-python driver and well-supported on Google Cloud.
    # Pooling is essential for Cloud SQL connection efficiency.
    engine = create_engine(
        DATABASE_URL,
        pool_size=5,
        max_overflow=10,
        pool_pre_ping=True,
    )
else:
    # SQLite configuration (Local Development)
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False},
    )

SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
