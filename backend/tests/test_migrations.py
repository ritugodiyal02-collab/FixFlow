import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.pool import StaticPool

from app.database import Base
import app.models
from app.migrations import migrate_database


OLD_VISIT_REPORT_DDL = """
CREATE TABLE visit_reports (
    id VARCHAR NOT NULL PRIMARY KEY,
    job_id VARCHAR NOT NULL REFERENCES jobs(id),
    technician_id VARCHAR NOT NULL,
    technician_name VARCHAR NOT NULL,
    visit_date_time_iso VARCHAR NOT NULL,
    outcome VARCHAR NOT NULL,
    work_performed TEXT NOT NULL,
    observations TEXT NOT NULL,
    diagnosis TEXT NOT NULL,
    incomplete_reason TEXT,
    required_part_sku VARCHAR,
    required_part_name VARCHAR,
    required_quantity INTEGER,
    additional_notes TEXT,
    recorded_at DATETIME NOT NULL
)
"""


class MigrationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.tables["jobs"].create(bind=self.engine)
        with self.engine.begin() as connection:
            connection.execute(text(OLD_VISIT_REPORT_DDL))
            connection.execute(
                text(
                    "INSERT INTO jobs (id, title, reported_issue, status, priority, "
                    "appliance, customer, assigned_technician, scheduled_slot, "
                    "sla_deadline_iso, updated_at_iso) VALUES "
                    "('JOB-OLD', 'Old job', 'Issue', 'ASSIGNED', 'STANDARD', '{}', "
                    "'{}', '{}', 'Today', 'iso', 'iso')"
                )
            )
            connection.execute(
                text(
                    "INSERT INTO visit_reports (id, job_id, technician_id, technician_name, "
                    "visit_date_time_iso, outcome, work_performed, observations, diagnosis, "
                    "recorded_at) VALUES "
                    "('VR-OLD', 'JOB-OLD', 'tech-01', 'Rohan Verma', 'iso', 'INCOMPLETE', "
                    "'Inspected unit', 'Faulty compressor', 'Compressor fault', '2026-12-01 00:00:00')"
                )
            )

    def tearDown(self):
        self.engine.dispose()

    def test_migration_is_additive_idempotent_and_preserves_records(self):
        with patch("app.migrations.engine", self.engine):
            first = migrate_database()
            second = migrate_database()

        self.assertIn("visit_reports.customer_complaint", first)
        self.assertIn("visit_reports.confirmation_key", first)
        self.assertEqual(second, [])

        columns = {item["name"] for item in inspect(self.engine).get_columns("visit_reports")}
        for expected in (
            "customer_complaint",
            "visit_start_iso",
            "visit_end_iso",
            "parts_used",
            "pending_actions",
            "submitted_at_iso",
            "confirmation_key",
        ):
            self.assertIn(expected, columns)

        with self.engine.connect() as connection:
            row = connection.execute(
                text("SELECT id, diagnosis FROM visit_reports WHERE id = 'VR-OLD'")
            ).one()
            job = connection.execute(
                text("SELECT status FROM jobs WHERE id = 'JOB-OLD'")
            ).one()
        self.assertEqual(row.diagnosis, "Compressor fault")
        self.assertEqual(job.status, "ASSIGNED")

        tables = set(inspect(self.engine).get_table_names())
        self.assertIn("conversation_contexts", tables)


if __name__ == "__main__":
    unittest.main()
