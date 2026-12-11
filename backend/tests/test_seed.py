import unittest
from unittest.mock import patch

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import InventoryPart, Job
from app.seed import seed_database


class SeedTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.session_factory = sessionmaker(bind=self.engine)
        self.engine_patch = patch("app.seed.engine", self.engine)
        self.session_patch = patch(
            "app.seed.SessionLocal", self.session_factory
        )
        self.engine_patch.start()
        self.session_patch.start()

    def tearDown(self):
        self.session_patch.stop()
        self.engine_patch.stop()
        self.engine.dispose()

    def test_seed_is_idempotent_and_includes_demo_ac_job(self):
        seed_database()
        seed_database()

        with self.session_factory() as db:
            self.assertIsNotNone(db.get(Job, "JOB-AC-2041"))
            self.assertIsNotNone(db.get(Job, "JOB-RF-1088"))
            self.assertIsNotNone(
                db.get(InventoryPart, "CMP-VLT-15T-R32")
            )
            self.assertIsNotNone(
                db.get(InventoryPart, "CMP-LG-RF322-INV")
            )
            self.assertEqual(
                db.scalar(select(func.count()).select_from(Job)), 2
            )
            self.assertEqual(
                db.scalar(
                    select(func.count()).select_from(InventoryPart)
                ),
                2,
            )
            ac_job = db.get(Job, "JOB-AC-2041")
            self.assertEqual(ac_job.assigned_technician["id"], "tech-01")
            self.assertEqual(ac_job.status, "ASSIGNED")

    def test_seed_does_not_overwrite_active_workflow_state(self):
        seed_database()

        with self.session_factory() as db:
            job = db.get(Job, "JOB-AC-2041")
            job.status = "AWAITING_APPROVAL"
            db.commit()

        seed_database()

        with self.session_factory() as db:
            job = db.get(Job, "JOB-AC-2041")
            self.assertEqual(job.status, "AWAITING_APPROVAL")


if __name__ == "__main__":
    unittest.main()
