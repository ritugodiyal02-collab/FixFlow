import unittest

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from unittest.mock import patch

from app.database import Base
from app.models import (
    AuditLog,
    InventoryCheck,
    InventoryPart,
    Job,
    PurchaseRequest,
    RevisitSchedule,
    VisitReport,
)
from app.revisit_service import get_revisit_availability, schedule_revisit
from app.schemas import ScheduleRevisitRequest
from app.seed import seed_database
from app.test_seed import (
    AUDIT_FIXTURES,
    CHECK_FIXTURES,
    JOB_FIXTURES,
    PART_FIXTURES,
    PURCHASE_FIXTURES,
    VISIT_FIXTURES,
    reset_test_data,
    seed_test_data,
)
from app.validation import validate_visit_report_input
from app.schemas import CreateVisitReportRequest
from app.visit_service import part_is_compatible


class TestSeedTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.session_factory = sessionmaker(bind=self.engine)
        self.db = self.session_factory()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def count(self, model):
        return self.db.scalar(select(func.count()).select_from(model))

    def test_initial_fixture_creation(self):
        created = seed_test_data(self.db)

        self.assertEqual(
            created,
            {
                "parts": len(PART_FIXTURES),
                "jobs": len(JOB_FIXTURES),
                "visits": len(VISIT_FIXTURES),
                "checks": len(CHECK_FIXTURES),
                "purchase_requests": len(PURCHASE_FIXTURES),
                "audits": len(AUDIT_FIXTURES),
            },
        )
        for fixture in JOB_FIXTURES:
            self.assertIsNotNone(self.db.get(Job, fixture["id"]))
        for fixture in PART_FIXTURES:
            self.assertIsNotNone(self.db.get(InventoryPart, fixture["id"]))
        for fixture in VISIT_FIXTURES:
            self.assertIsNotNone(self.db.get(VisitReport, fixture["id"]))
        for fixture in PURCHASE_FIXTURES:
            self.assertIsNotNone(self.db.get(PurchaseRequest, fixture["id"]))

    def test_repeated_seeding_creates_no_duplicates(self):
        seed_test_data(self.db)
        second = seed_test_data(self.db)

        self.assertEqual(
            second,
            {
                "parts": 0,
                "jobs": 0,
                "visits": 0,
                "checks": 0,
                "purchase_requests": 0,
                "audits": 0,
            },
        )
        self.assertEqual(self.count(Job), len(JOB_FIXTURES))
        self.assertEqual(self.count(InventoryPart), len(PART_FIXTURES))
        self.assertEqual(self.count(VisitReport), len(VISIT_FIXTURES))
        self.assertEqual(self.count(InventoryCheck), len(CHECK_FIXTURES))
        self.assertEqual(self.count(PurchaseRequest), len(PURCHASE_FIXTURES))
        self.assertEqual(self.count(AuditLog), len(AUDIT_FIXTURES))

    def test_reset_and_reseed_restores_fixtures(self):
        seed_test_data(self.db)
        job = self.db.get(Job, "TEST-JOB-01-HAPPY")
        job.status = "COMPLETED"
        part = self.db.get(InventoryPart, "TEST-PART-VLT-COMP-ALT")
        part.available_quantity = 0
        self.db.commit()

        removed = reset_test_data(self.db)
        self.assertEqual(removed["jobs"], len(JOB_FIXTURES))
        self.assertEqual(removed["inventory_parts"], len(PART_FIXTURES))
        self.assertEqual(self.count(Job), 0)
        self.assertEqual(self.count(InventoryPart), 0)
        self.assertEqual(self.count(VisitReport), 0)
        self.assertEqual(self.count(PurchaseRequest), 0)
        self.assertEqual(self.count(InventoryCheck), 0)
        self.assertEqual(self.count(AuditLog), 0)

        seed_test_data(self.db)
        self.assertEqual(
            self.db.get(Job, "TEST-JOB-01-HAPPY").status, "ASSIGNED"
        )
        self.assertEqual(
            self.db.get(InventoryPart, "TEST-PART-VLT-COMP-ALT").available_quantity,
            4,
        )

    def test_isolation_from_existing_demo_records(self):
        with patch("app.seed.engine", self.engine), patch(
            "app.seed.SessionLocal", self.session_factory
        ):
            seed_database()

        demo_job = self.db.get(Job, "JOB-AC-2041")
        demo_part = self.db.get(InventoryPart, "CMP-VLT-15T-R32")
        demo_job.status = "AWAITING_APPROVAL"
        demo_part.available_quantity = 1
        self.db.commit()

        seed_test_data(self.db)

        demo_job = self.db.get(Job, "JOB-AC-2041")
        demo_part = self.db.get(InventoryPart, "CMP-VLT-15T-R32")
        self.assertEqual(demo_job.status, "AWAITING_APPROVAL")
        self.assertEqual(demo_part.available_quantity, 1)
        self.assertEqual(self.count(Job), 2 + len(JOB_FIXTURES))
        self.assertEqual(self.count(InventoryPart), 2 + len(PART_FIXTURES))

        reset_test_data(self.db)

        self.assertIsNotNone(self.db.get(Job, "JOB-AC-2041"))
        self.assertIsNotNone(self.db.get(InventoryPart, "CMP-VLT-15T-R32"))
        self.assertEqual(self.db.get(Job, "JOB-AC-2041").status, "AWAITING_APPROVAL")
        self.assertEqual(
            self.db.get(InventoryPart, "CMP-VLT-15T-R32").available_quantity, 1
        )
        self.assertEqual(self.count(Job), 2)
        self.assertEqual(self.count(InventoryPart), 2)

    def test_initial_job_statuses(self):
        expected = {
            "TEST-JOB-01-HAPPY": "ASSIGNED",
            "TEST-JOB-02-HINDI": "ASSIGNED",
            "TEST-JOB-03-STOCK": "INCOMPLETE_PART_REQUIRED",
            "TEST-JOB-04-AMBIGUOUS": "ASSIGNED",
            "TEST-JOB-05-REJECT": "AWAITING_APPROVAL",
            "TEST-JOB-06-DUPLICATE": "AWAITING_APPROVAL",
            "TEST-JOB-07-VOICE": "IN_PROGRESS",
            "TEST-JOB-08-UNAUTHORIZED": "AWAITING_APPROVAL",
        }
        seed_test_data(self.db)

        for fixture in JOB_FIXTURES:
            job = self.db.get(Job, fixture["id"])
            self.assertEqual(job.status, expected[fixture["id"]])
            self.assertEqual(job.assigned_technician["id"], "tech-01")

    def test_inventory_quantities_and_prices(self):
        expected = {
            "TEST-PART-VLT-COMP-ZERO": (0, 7850.0),
            "TEST-PART-VLT-COMP-ALT": (4, 7420.0),
            "TEST-PART-VLT-FAN-MOTOR": (3, 2350.0),
            "TEST-PART-VLT-INV-PCB": (0, 5400.0),
            "TEST-PART-UNI-CAPACITOR": (6, 480.0),
        }
        seed_test_data(self.db)

        for part_id, (quantity, price) in expected.items():
            part = self.db.get(InventoryPart, part_id)
            self.assertEqual(part.available_quantity, quantity)
            self.assertEqual(part.unit_price_inr, price)
            self.assertTrue(part.sku.startswith("TEST-"))
            self.assertIn("Synthetic", part.supplier["name"])

    def test_purchase_request_relationships_and_calculations(self):
        seed_test_data(self.db)

        for fixture in PURCHASE_FIXTURES:
            purchase = self.db.get(PurchaseRequest, fixture["id"])
            job = self.db.get(Job, purchase.job_id)
            visit = self.db.get(VisitReport, purchase.visit_report_id)
            part = self.db.get(InventoryPart, purchase.part_id)

            self.assertIsNotNone(job)
            self.assertIsNotNone(visit)
            self.assertIsNotNone(part)
            self.assertEqual(visit.job_id, purchase.job_id)
            self.assertEqual(purchase.status, "PENDING_APPROVAL")
            self.assertEqual(purchase.shortage_quantity, 1)
            self.assertEqual(purchase.available_quantity, 0)
            self.assertEqual(purchase.required_quantity, 1)
            self.assertEqual(purchase.total_amount_inr, part.unit_price_inr)
            self.assertTrue(part_is_compatible(part, job))

        self.assertEqual(
            self.db.scalar(
                select(func.count()).select_from(PurchaseRequest).where(
                    PurchaseRequest.job_id == "TEST-JOB-06-DUPLICATE",
                    PurchaseRequest.status == "PENDING_APPROVAL",
                )
            ),
            1,
        )

    def test_visit_fixtures_pass_real_validation(self):
        seed_test_data(self.db)

        for fixture in VISIT_FIXTURES:
            visit = self.db.get(VisitReport, fixture["id"])
            report = CreateVisitReportRequest(
                technicianId=visit.technician_id,
                technicianName=visit.technician_name,
                visitDateTimeIso=visit.visit_date_time_iso,
                workPerformed=visit.work_performed,
                observations=visit.observations,
                diagnosis=visit.diagnosis,
                outcome=visit.outcome,
                incompleteReason=visit.incomplete_reason,
                requiredPartSku=visit.required_part_sku,
                requiredPartName=visit.required_part_name,
                requiredQuantity=visit.required_quantity,
            )
            self.assertEqual(validate_visit_report_input(report), {})
            job = self.db.get(Job, visit.job_id)
            part = self.db.scalar(
                select(InventoryPart).where(InventoryPart.sku == visit.required_part_sku)
            )
            self.assertIsNotNone(part)
            self.assertTrue(part_is_compatible(part, job))

    def test_valid_revisit_setup(self):
        seed_test_data(self.db)

        availability = get_revisit_availability(self.db, "TEST-JOB-03-STOCK")
        self.assertTrue(availability["eligibility"]["eligible"])
        self.assertEqual(
            availability["eligibility"]["code"], "ELIGIBLE_STOCK_AVAILABLE"
        )
        available_slots = [slot["id"] for slot in availability["slots"] if slot["available"]]
        self.assertGreater(len(available_slots), 0)
        slot_id = available_slots[0]

        blocked = get_revisit_availability(self.db, "TEST-JOB-06-DUPLICATE")
        self.assertFalse(blocked["eligibility"]["eligible"])
        self.assertEqual(
            blocked["eligibility"]["code"], "PENDING_APPROVAL_BLOCKED"
        )

        revisit = schedule_revisit(
            self.db,
            "TEST-JOB-03-STOCK",
            ScheduleRevisitRequest(
                slot_id=slot_id,
                technician_id="tech-01",
                technician_name="Rohan Verma",
            ),
        )
        self.assertEqual(revisit["status"], "CONFIRMED")
        self.assertEqual(self.db.get(Job, "TEST-JOB-03-STOCK").status, "REVISIT_SCHEDULED")
        self.assertEqual(self.count(RevisitSchedule), 1)

        reset_test_data(self.db)
        self.assertEqual(self.count(RevisitSchedule), 0)
        self.assertIsNone(self.db.get(Job, "TEST-JOB-03-STOCK"))

        seed_test_data(self.db)
        self.assertEqual(
            self.db.get(Job, "TEST-JOB-03-STOCK").status,
            "INCOMPLETE_PART_REQUIRED",
        )
        self.assertEqual(
            get_revisit_availability(self.db, "TEST-JOB-03-STOCK")["eligibility"][
                "eligible"
            ],
            True,
        )

    def test_voice_jobs_are_active_and_assigned_to_demo_technician(self):
        seed_test_data(self.db)

        job = self.db.get(Job, "TEST-JOB-07-VOICE")
        self.assertEqual(job.status, "IN_PROGRESS")
        self.assertEqual(job.assigned_technician["id"], "tech-01")
        self.assertIsNone(
            self.db.scalar(
                select(PurchaseRequest.id).where(
                    PurchaseRequest.job_id == job.id,
                    PurchaseRequest.status == "PENDING_APPROVAL",
                )
            )
        )

        ambiguous_job = self.db.get(Job, "TEST-JOB-04-AMBIGUOUS")
        compressor_parts = [
            part
            for part in self.db.scalars(select(InventoryPart)).all()
            if "compressor" in part.name.lower()
            and part_is_compatible(part, ambiguous_job)
        ]
        self.assertEqual(len(compressor_parts), 2)


if __name__ == "__main__":
    unittest.main()
