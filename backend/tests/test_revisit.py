import unittest

from fastapi import HTTPException
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import (
    AuditLog,
    InventoryPart,
    Job,
    PurchaseRequest,
    RevisitSchedule,
    VisitReport,
)
from app.read_service import get_dashboard_summary, get_job_detail
from app.revisit_service import (
    get_revisit_availability,
    schedule_revisit,
)
from app.schemas import ScheduleRevisitRequest


class RevisitTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=engine)
        self.session_factory = sessionmaker(bind=engine)
        self.db = self.session_factory()
        self.db.add(
            Job(
                id="JOB-AC-2041",
                title="Split AC not cooling",
                reported_issue="Compressor trips breaker.",
                status="ASSIGNED",
                priority="URGENT",
                appliance={
                    "category": "AC",
                    "brand": "Voltas",
                    "modelNumber": "183V Vectra Elite 1.5T",
                    "capacityLabel": "1.5 Ton Inverter Split AC",
                    "warrantyStatus": "OUT_OF_WARRANTY",
                },
                customer={
                    "id": "CUST-104",
                    "name": "Ananya Deshmukh",
                    "phone": "9000000104",
                    "locality": "Indiranagar",
                    "city": "Bengaluru",
                    "addressLine": "12th Main",
                    "preferredWindow": "Today",
                },
                assigned_technician={
                    "id": "tech-01",
                    "name": "Rohan Verma",
                    "zone": "Bengaluru East",
                    "languages": ["Hindi", "English"],
                },
                scheduled_slot="Today",
                sla_deadline_iso="2026-12-06T12:00:00+05:30",
                updated_at_iso="2026-12-05T11:18:00+05:30",
            )
        )
        self.db.add(
            InventoryPart(
                id="CMP-VLT-15T-R32",
                sku="CMP-VLT-15T-R32",
                name="AC Compressor — Voltas 1.5T R32 Inverter Rotary",
                category="AC",
                compatible_brands=["Voltas"],
                compatible_models=["183V Vectra Elite 1.5T"],
                available_quantity=0,
                min_stock_threshold=1,
                unit_price_inr=7850,
                warehouse_location="Bengaluru Central Depot",
                supplier={
                    "id": "SUP-DHV-01",
                    "name": "Deccan HVAC Spares",
                    "contactPhone": "",
                    "leadTimeDays": 1,
                    "quotePrefix": "QT-DHV",
                },
            )
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def add_visit_and_request(self, status="PENDING_APPROVAL"):
        self.db.add(
            VisitReport(
                id="VR-1",
                job_id="JOB-AC-2041",
                technician_id="tech-01",
                technician_name="Rohan Verma",
                visit_date_time_iso="2026-12-05T10:00:00Z",
                outcome="INCOMPLETE",
                work_performed="Inspected compressor and wiring.",
                observations="Compressor does not start.",
                diagnosis="Compressor faulty; replacement required.",
                incomplete_reason="Compatible compressor out of stock.",
                required_part_sku="CMP-VLT-15T-R32",
                required_part_name="AC Compressor — Voltas 1.5T R32 Inverter Rotary",
                required_quantity=1,
            )
        )
        self.db.add(
            PurchaseRequest(
                id="PR-1",
                job_id="JOB-AC-2041",
                visit_report_id="VR-1",
                part_id="CMP-VLT-15T-R32",
                part_sku="CMP-VLT-15T-R32",
                part_name="AC Compressor — Voltas 1.5T R32 Inverter Rotary",
                required_quantity=1,
                available_quantity=0,
                shortage_quantity=1,
                unit_price_inr=7850,
                total_amount_inr=7850,
                status=status,
                decided_by_manager_id=(
                    "mgr-01" if status in ("APPROVED", "REJECTED") else None
                ),
                decision_note=(
                    "Approved for procurement."
                    if status == "APPROVED"
                    else "Rejected by manager." if status == "REJECTED" else None
                ),
            )
        )
        job = self.db.get(Job, "JOB-AC-2041")
        job.status = (
            "INCOMPLETE_PART_REQUIRED"
            if status != "PENDING_APPROVAL"
            else "AWAITING_APPROVAL"
        )
        self.db.commit()

    def test_availability_requires_a_visit_or_approved_purchase(self):
        result = get_revisit_availability(self.db, "JOB-AC-2041")

        self.assertFalse(result["eligibility"]["eligible"])
        self.assertEqual(
            result["eligibility"]["code"], "INCOMPLETE_VISIT_REQUIRED"
        )
        self.assertTrue(any(slot["available"] for slot in result["slots"]))

    def test_pending_purchase_request_blocks_scheduling(self):
        self.add_visit_and_request("PENDING_APPROVAL")

        result = get_revisit_availability(self.db, "JOB-AC-2041")

        self.assertFalse(result["eligibility"]["eligible"])
        self.assertEqual(
            result["eligibility"]["code"], "PENDING_APPROVAL_BLOCKED"
        )
        
        slot_id = result["slots"][0]["id"]
        with self.assertRaises(HTTPException) as context:
            schedule_revisit(
                self.db,
                "JOB-AC-2041",
                ScheduleRevisitRequest(
                    slot_id=slot_id,
                    technician_id="tech-01",
                    technician_name="Rohan Verma",
                ),
            )
        self.assertEqual(context.exception.status_code, 409)

    def test_rejected_purchase_request_blocks_scheduling(self):
        self.add_visit_and_request("REJECTED")

        result = get_revisit_availability(self.db, "JOB-AC-2041")

        self.assertFalse(result["eligibility"]["eligible"])
        self.assertEqual(
            result["eligibility"]["code"], "REJECTED_PURCHASE_BLOCKED"
        )

    def test_approved_purchase_request_can_schedule_and_persist(self):
        self.add_visit_and_request("APPROVED")

        availability = get_revisit_availability(self.db, "JOB-AC-2041")
        self.assertTrue(availability["eligibility"]["eligible"])
        self.assertEqual(
            availability["eligibility"]["code"], "ELIGIBLE_PART_APPROVED"
        )

        slot = next(s for s in availability["slots"] if s["available"])
        revisit = schedule_revisit(
            self.db,
            "JOB-AC-2041",
            ScheduleRevisitRequest(
                slot_id=slot["id"],
                technician_id="tech-01",
                technician_name="Rohan Verma",
                notes="Collect approved compressor from depot.",
            ),
        )

        self.assertEqual(revisit["status"], "CONFIRMED")
        self.assertEqual(revisit["slotId"], slot["id"])
        self.assertEqual(revisit["linkedPurchaseRequestId"], "PR-1")
        self.assertTrue(revisit["customerConfirmed"])

        job = self.db.get(Job, "JOB-AC-2041")
        self.assertEqual(job.status, "REVISIT_SCHEDULED")
        self.assertEqual(
            self.db.scalar(select(func.count()).select_from(RevisitSchedule)),
            1,
        )
        audit = self.db.scalar(
            select(AuditLog).where(AuditLog.action == "schedule_revisit")
        )
        self.assertIsNotNone(audit)

        detail = get_job_detail(self.db, "JOB-AC-2041")
        self.assertEqual(detail["revisit"]["id"], revisit["id"])
        self.assertEqual(
            detail["job"]["confirmedRevisitWindow"],
            slot["windowLabel"],
        )
        summary = get_dashboard_summary(self.db)
        self.assertEqual(summary["revisitsScheduledCount"], 1)

    def test_schedule_rejects_unassigned_technician_and_duplicate(self):
        self.add_visit_and_request("APPROVED")

        availability = get_revisit_availability(self.db, "JOB-AC-2041")
        slot_id = next(s["id"] for s in availability["slots"] if s["available"])

        with self.assertRaises(HTTPException) as context:
            schedule_revisit(
                self.db,
                "JOB-AC-2041",
                ScheduleRevisitRequest(
                    slot_id=slot_id,
                    technician_id="tech-02",
                    technician_name="Other Technician",
                ),
            )
        self.assertEqual(context.exception.status_code, 403)

        schedule_revisit(
            self.db,
            "JOB-AC-2041",
            ScheduleRevisitRequest(
                slot_id=slot_id,
                technician_id="tech-01",
                technician_name="Rohan Verma",
            ),
        )
        
        # Find another available slot for the duplicate test
        next_slot_id = next(
            s["id"] for s in availability["slots"] 
            if s["available"] and s["id"] != slot_id
        )
        
        with self.assertRaises(HTTPException) as context:
            schedule_revisit(
                self.db,
                "JOB-AC-2041",
                ScheduleRevisitRequest(
                    slot_id=next_slot_id,
                    technician_id="tech-01",
                    technician_name="Rohan Verma",
                ),
            )
        self.assertEqual(context.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
