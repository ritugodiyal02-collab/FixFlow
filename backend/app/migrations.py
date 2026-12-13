"""Additive, idempotent SQLite migrations for existing FixFlow databases.

``Base.metadata.create_all`` only creates missing tables; it never adds
columns to tables that already exist. This module adds the new visit-report
columns in place without deleting or rewriting any existing records.

Every migration is guarded by an inspection of the live schema, so running it
more than once is a no-op. Run it via ``python -m app.migrations`` or let the
FastAPI startup path call it.
"""

from sqlalchemy import inspect, text

from app.database import Base, engine


VISIT_REPORT_COLUMNS = {
    "customer_complaint": "TEXT",
    "visit_start_iso": "VARCHAR",
    "visit_end_iso": "VARCHAR",
    "parts_used": "JSON NOT NULL DEFAULT '[]'",
    "pending_actions": "JSON NOT NULL DEFAULT '[]'",
    "submitted_at_iso": "VARCHAR",
    "confirmation_key": "VARCHAR",
}

PURCHASE_REQUEST_COLUMNS = {
    "decided_by_manager_name": "VARCHAR",
    "decided_at_iso": "VARCHAR",
}


def _column_exists(table: str, column: str) -> bool:
    return column in {
        item["name"] for item in inspect(engine).get_columns(table)
    }


def _add_column(table: str, column: str, definition: str) -> bool:
    if _column_exists(table, column):
        return False
    with engine.begin() as connection:
        connection.execute(
            text(f'ALTER TABLE "{table}" ADD COLUMN "{column}" {definition}')
        )
    return True


def migrate_database() -> list[str]:
    """Create missing tables and add missing columns. Returns what was added."""
    # Ensure models are imported so metadata is populated
    import app.models

    Base.metadata.create_all(bind=engine)

    added: list[str] = []
    tables = inspect(engine).get_table_names()
    if "visit_reports" in tables:
        for column, definition in VISIT_REPORT_COLUMNS.items():
            if _add_column("visit_reports", column, definition):
                added.append(f"visit_reports.{column}")

        # Guard index creation by column existence
        if _column_exists("visit_reports", "confirmation_key"):
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_visit_reports_confirmation_key "
                        "ON visit_reports (confirmation_key)"
                    )
                )
    else:
        # A fresh database gets all columns from create_all above.
        added.append("visit_reports (created with new columns)")

    if "purchase_requests" in tables:
        for column, definition in PURCHASE_REQUEST_COLUMNS.items():
            if _add_column("purchase_requests", column, definition):
                added.append(f"purchase_requests.{column}")
    else:
        added.append("purchase_requests (created with new columns)")

    return added


if __name__ == "__main__":
    import sys
    import traceback

    try:
        changes = migrate_database()
        print("MIGRATION_SUCCESS")
        print("Schema changes applied:", changes or "none (already up to date)")
    except Exception as e:
        print("MIGRATION_FAILED", file=sys.stderr)
        traceback.print_exc()
        sys.exit(1)

