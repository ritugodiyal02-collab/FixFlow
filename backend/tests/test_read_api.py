import unittest
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.main import (
    create_visit_report,
    list_inventory_parts,
    list_jobs,
    list_purchase_requests,
    manager_dashboard_summary,
    purchase_request_decision,
    read_job_detail,
)
from app.models import (
    AuditLog,
    InventoryCheck,
    InventoryPart,
    Job,
    PurchaseRequest,
    VisitReport,
)
from app.schemas import CreateVisitReportRequest, ManagerDecisionRequest


class ReadApiTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=engine)
        self.session_factory = sessionmaker(bind=engine)
        self.db = self.session_factory()
        self.add_fixtures()

    def tearDown(self):
        self.db.close()

    def add_fixtures(self):
        job = Job(
            id="JOB-RF-1088",
            title="Refrigerator not cooling",
            reported_issue="The refrigerator is warm.",
            status="INCOMPLETE_PART_REQUIRED",
            priority="HIGH",
            appliance={
                "category": "REFRIGERATOR",
                "brand": "LG",
                "modelNumber": "GL-T322RPZY",
                "capacityLabel": "322L",
                "warrantyStatus": "IN_WARRANTY",
            },
            customer={
                "id": "CUST-119",
                "name": "Vikramjit Singh",
                "phone": "9000000119",
                "locality": "Koramangala",
                "city": "Bengaluru",
                "addressLine": "80 Feet Road",
                "preferredWindow": "Today afternoon",
            },
            assigned_technician={
                "id": "tech-01",
                "name": "Rohan Verma",
                "zone": "Bengaluru East",
                "languages": ["Hindi", "English"],
            },
            scheduled_slot="Today afternoon",
            sla_deadline_iso="2026-12-06T18:00:00+05:30",
            updated_at_iso="2026-12-06T08:45:00+05:30",
        )
        part = InventoryPart(
            id="CMP-LG-RF322-INV",
            sku="CMP-LG-RF322-INV",
            name="LG refrigerator compressor",
            category="REFRIGERATOR",
            compatible_brands=["LG"],
            compatible_models=["GL-T322RPZY"],
            available_quantity=0,
            min_stock_threshold=2,
            unit_price_inr=6950,
            warehouse_location="Bengaluru Central Depot",
            supplier={
                "id": "SUP-KRC-03",
                "name": "Kaveri Components",
                "contactPhone": "08040000175",
                "leadTimeDays": 2,
                "quotePrefix": "QT-KRC",
            },
        )
        visit = VisitReport(
            id="VISIT-001",
            job_id=job.id,
            technician_id="tech-01",
            technician_name="Rohan Verma",
            visit_date_time_iso="2026-12-06T10:00:00Z",
            outcome="INCOMPLETE",
            work_performed="Inspected the compressor.",
            observations="Compressor will not start.",
            diagnosis="Compressor failure.",
            incomplete_reason="Part unavailable.",
            required_part_sku=part.sku,
            required_part_name=part.name,
            required_quantity=2,
        )
        self.db.add_all([job, part, visit])
        self.db.flush()
        self.db.add_all(
            [
                PurchaseRequest(
                    id="PO-001",
                    job_id=job.id,
                    visit_report_id=visit.id,
                    part_id=part.id,
                    part_sku=part.sku,
                    part_name=part.name,
                    required_quantity=2,
                    available_quantity=0,
                    shortage_quantity=2,
                    unit_price_inr=6950,
                    total_amount_inr=13900,
                    status="PENDING_APPROVAL",
                    requested_at=datetime.now(timezone.utc),
                ),
                InventoryCheck(
                    id="CHECK-001",
                    job_id=job.id,
                    visit_report_id=visit.id,
                    details={
                        "partId": part.id,
                        "partSku": part.sku,
                        "availability": "OUT_OF_STOCK",
                        "checkedAtIso": "2026-12-06T10:01:00Z",
                    },
                    checked_at_iso="2026-12-06T10:01:00Z",
                ),
                AuditLog(
                    id="AUDIT-001",
                    job_id=job.id,
                    actor_name="Rohan Verma",
                    actor_role="technician",
                    channel="TECHNICIAN_UI",
                    action="VISIT_REPORTED",
                    outcome="SUCCESS",
                    summary="Visit report recorded.",
                    timestamp=datetime.now(timezone.utc),
                ),
                Job(
                    id="JOB-OTHER",
                    title="Other job",
                    reported_issue="Other issue.",
                    status="ASSIGNED",
                    priority="STANDARD",
                    appliance=job.appliance,
                    customer=job.customer,
                    assigned_technician={
                        "id": "tech-02",
                        "name": "Another Technician",
                        "zone": "Bengaluru West",
                        "languages": ["English"],
                    },
                    scheduled_slot="Tomorrow",
                    sla_deadline_iso="2026-12-07T18:00:00+05:30",
                    updated_at_iso="2026-12-06T09:00:00+05:30",
                ),
            ]
        )
        self.db.commit()

    def test_jobs_support_technician_filter_and_camel_case(self):
        jobs = list_jobs("tech-01", self.db)

        self.assertEqual([job["id"] for job in jobs], ["JOB-RF-1088"])
        self.assertIn("assignedTechnician", jobs[0])
        self.assertIn("updatedAtIso", jobs[0])

    def test_missing_job_detail_returns_404(self):
        with self.assertRaises(HTTPException) as error:
            read_job_detail("JOB-MISSING", self.db)

        self.assertEqual(error.exception.status_code, 404)

    def test_job_detail_contains_supported_related_data(self):
        detail = read_job_detail("JOB-RF-1088", self.db)

        self.assertEqual(detail["job"]["id"], "JOB-RF-1088")
        self.assertEqual(detail["visitReports"][0]["technicianId"], "tech-01")
        self.assertEqual(
            detail["latestInventoryCheck"]["availability"], "OUT_OF_STOCK"
        )
        self.assertEqual(detail["purchaseRequests"][0]["id"], "PO-001")
        self.assertEqual(detail["auditTrail"][0]["action"], "VISIT_REPORTED")
        self.assertIsNone(detail["revisit"])
        self.assertEqual(detail["slaAlerts"], [])

    def test_inventory_and_approvals_return_camel_case_data(self):
        inventory = list_inventory_parts("refrigerator", self.db)
        approvals = list_purchase_requests(self.db)

        self.assertEqual(inventory[0]["availableQuantity"], 0)
        self.assertIn("compatibleModels", inventory[0])
        self.assertIn("warehouseLocation", inventory[0])
        self.assertEqual(approvals[0]["requestedByTechnicianId"], "tech-01")
        self.assertEqual(approvals[0]["quote"]["unitPriceInr"], 6950)

    def test_dashboard_summary_counts_persisted_records(self):
        summary = manager_dashboard_summary(self.db)

        self.assertEqual(
            set(summary),
            {
                "activeJobsCount",
                "incompleteJobsCount",
                "pendingApprovalsCount",
                "openSlaAlertsCount",
                "revisitsScheduledCount",
                "pendingApprovalValueInr",
            },
        )
        self.assertEqual(summary["activeJobsCount"], 2)
        self.assertEqual(summary["incompleteJobsCount"], 1)
        self.assertEqual(summary["pendingApprovalsCount"], 1)
        self.assertEqual(summary["openSlaAlertsCount"], 0)
        self.assertEqual(summary["revisitsScheduledCount"], 0)
        self.assertEqual(summary["pendingApprovalValueInr"], 13900)

    def test_dashboard_summary_is_zero_for_empty_database(self):
        empty_engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=empty_engine)
        with Session(empty_engine) as empty_db:
            summary = manager_dashboard_summary(empty_db)

        self.assertEqual(
            summary,
            {
                "activeJobsCount": 0,
                "incompleteJobsCount": 0,
                "pendingApprovalsCount": 0,
                "openSlaAlertsCount": 0,
                "revisitsScheduledCount": 0,
                "pendingApprovalValueInr": 0,
            },
        )

    def test_visit_submission_returns_complete_frontend_result(self):
        report = CreateVisitReportRequest(
            technicianId="tech-01",
            technicianName="Rohan Verma",
            visitDateTimeIso="2026-12-06T11:00:00Z",
            workPerformed="Inspected the compressor.",
            observations="Compressor will not start.",
            diagnosis="Compressor failure.",
            outcome="INCOMPLETE",
            incompleteReason="Part unavailable.",
            requiredPartSku="CMP-LG-RF322-INV",
            requiredPartName="LG refrigerator compressor",
            requiredQuantity=2,
        )

        result = create_visit_report("JOB-RF-1088", report, self.db)

        self.assertIn("recordedAtIso", result["visitReport"])
        self.assertIn("quote", result["purchaseRequest"])
        self.assertEqual(result["jobDetail"]["job"]["id"], "JOB-RF-1088")
        self.assertIsNone(result["jobDetail"]["revisit"])
        self.assertEqual(result["jobDetail"]["slaAlerts"], [])

    def test_manager_decision_returns_complete_frontend_result(self):
        decision = ManagerDecisionRequest(
            managerId="MANAGER-1",
            managerName="Manager One",
            decision="APPROVE",
            note="Approved",
        )

        result = purchase_request_decision(
            "PO-001",
            decision,
            x_demo_role="manager",
            db=self.db,
        )

        self.assertEqual(result["purchaseRequest"]["status"], "APPROVED")
        self.assertIn("quote", result["purchaseRequest"])
        self.assertEqual(result["jobDetail"]["job"]["id"], "JOB-RF-1088")
        self.assertIsNone(result["jobDetail"]["revisit"])
        self.assertEqual(result["jobDetail"]["slaAlerts"], [])


if __name__ == "__main__":
    unittest.main()
