"""Dedicated, repeatable test-data seeder for FixFlow end-to-end validation.

Every record created by this module uses a stable ``TEST-`` prefixed primary
key. That prefix is the only marker needed to distinguish fixtures from the
normal demo data, because the current SQLite schema has no dedicated tables or
"is fixture" columns for jobs, inventory, visits, or purchase requests.

The schema stores technicians, managers, customers, appliances, appliance
models and suppliers as JSON columns on Job / InventoryPart / PurchaseRequest.
This seeder reuses those columns and the existing validation/service helpers;
it does not add tables, change models, or alter business workflows.

Usage (run from ``backend/`` so the CWD-relative SQLite URL resolves correctly)::

    python -m app.test_seed          # idempotent seed
    python -m app.test_seed --reset  # reset dedicated fixtures, then seed
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.database import Base, SessionLocal, engine
from app.models import (
    AuditLog,
    InventoryCheck,
    InventoryPart,
    Job,
    PurchaseRequest,
    RevisitSchedule,
    VisitReport,
)
from app.schemas import CreateVisitReportRequest
from app.validation import validate_visit_report_input
from app.visit_service import calculate_stock_result, part_is_compatible


FIXTURE_PREFIX = "TEST-"
FIXTURE_TIMESTAMP = datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc)
FIXTURE_TIMESTAMP_ISO = "2026-12-05T10:00:00+05:30"

# ---------------------------------------------------------------------------
# People and organisations (embedded JSON: the schema has no tables for these)
# ---------------------------------------------------------------------------

TECHNICIANS = {
    "tech-01": {
        "id": "tech-01",
        "name": "Rohan Verma",
        "zone": "Bengaluru East",
        "languages": ["Hindi", "English", "Regional"],
    },
    "tech-02": {
        "id": "tech-02",
        "name": "Priya Nair (Synthetic)",
        "zone": "Bengaluru West",
        "languages": ["English", "Hindi", "Regional"],
    },
}

MANAGERS = {
    "mgr-01": {"id": "mgr-01", "name": "Anita Rao (Synthetic)"},
    "mgr-02": {"id": "mgr-02", "name": "Vikram Shetty (Synthetic)"},
}

SUPPLIERS = {
    "deccan": {
        "id": "TEST-SUP-DHV-01",
        "name": "Deccan HVAC Spares (Synthetic Test Supplier)",
        "contactPhone": "+91 80 4000 0112 (Synthetic)",
        "leadTimeDays": 1,
        "quotePrefix": "QT-TEST-DHV",
    },
    "apex": {
        "id": "TEST-SUP-ACD-02",
        "name": "Apex Cooling Distributors (Synthetic Test Supplier)",
        "contactPhone": "+91 80 4000 0148 (Synthetic)",
        "leadTimeDays": 1,
        "quotePrefix": "QT-TEST-ACD",
    },
    "kaveri": {
        "id": "TEST-SUP-KRC-03",
        "name": "Kaveri Refrigeration Components (Synthetic Test Supplier)",
        "contactPhone": "+91 80 4000 0175 (Synthetic)",
        "leadTimeDays": 2,
        "quotePrefix": "QT-TEST-KRC",
    },
}

CUSTOMERS = {
    "c01": {
        "id": "TEST-CUST-01",
        "name": "Aditi Sharma (Synthetic)",
        "phone": "+91 90000 00101 (Synthetic)",
        "locality": "Indiranagar",
        "city": "Bengaluru",
        "addressLine": "Flat 12, 5th Cross, Indiranagar (Synthetic)",
        "preferredWindow": "Today, 10:00 AM – 12:00 PM",
    },
    "c02": {
        "id": "TEST-CUST-02",
        "name": "Rahul Menon (Synthetic)",
        "phone": "+91 90000 00102 (Synthetic)",
        "locality": "Koramangala 4th Block",
        "city": "Bengaluru",
        "addressLine": "House 18, 80 Feet Road, Koramangala (Synthetic)",
        "preferredWindow": "Today, 11:30 AM – 01:30 PM",
    },
    "c03": {
        "id": "TEST-CUST-03",
        "name": "Kavya Iyer (Synthetic)",
        "phone": "+91 90000 00103 (Synthetic)",
        "locality": "HSR Layout Sector 2",
        "city": "Bengaluru",
        "addressLine": "21B, 19th Cross, HSR Layout (Synthetic)",
        "preferredWindow": "Tomorrow, 03:00 PM – 05:00 PM",
    },
    "c04": {
        "id": "TEST-CUST-04",
        "name": "Arjun Nair (Synthetic)",
        "phone": "+91 90000 00104 (Synthetic)",
        "locality": "Jayanagar 3rd Block",
        "city": "Bengaluru",
        "addressLine": "No. 7, 11th Main, Jayanagar (Synthetic)",
        "preferredWindow": "Today, 02:00 PM – 04:00 PM",
    },
    "c05": {
        "id": "TEST-CUST-05",
        "name": "Meera Krishnan (Synthetic)",
        "phone": "+91 90000 00105 (Synthetic)",
        "locality": "Whitefield",
        "city": "Bengaluru",
        "addressLine": "Flat 4C, Silver Springs, Whitefield (Synthetic)",
        "preferredWindow": "Today, 09:30 AM – 11:30 AM",
    },
    "c06": {
        "id": "TEST-CUST-06",
        "name": "Suresh Kulkarni (Synthetic)",
        "phone": "+91 90000 00106 (Synthetic)",
        "locality": "Domlur",
        "city": "Bengaluru",
        "addressLine": "No. 18, 2nd Stage, Domlur Layout (Synthetic)",
        "preferredWindow": "Tomorrow, 10:00 AM – 12:00 PM",
    },
    "c07": {
        "id": "TEST-CUST-07",
        "name": "Neha Deshmukh (Synthetic)",
        "phone": "+91 90000 00107 (Synthetic)",
        "locality": "Marathahalli",
        "city": "Bengaluru",
        "addressLine": "Flat 9, Lake View Apartments, Marathahalli (Synthetic)",
        "preferredWindow": "Today, 04:00 PM – 06:00 PM",
    },
    "c08": {
        "id": "TEST-CUST-08",
        "name": "Vikramjit Singh (Synthetic)",
        "phone": "+91 90000 00108 (Synthetic)",
        "locality": "Bellandur",
        "city": "Bengaluru",
        "addressLine": "House 33, Green Glen Layout, Bellandur (Synthetic)",
        "preferredWindow": "Today, 12:00 PM – 02:00 PM",
    },
}

APPLIANCE_AC_VOLTAS = {
    "category": "AC",
    "brand": "Voltas",
    "modelNumber": "183V Vectra Elite 1.5T",
    "capacityLabel": "1.5 Ton Inverter Split AC",
    "warrantyStatus": "OUT_OF_WARRANTY",
}


# ---------------------------------------------------------------------------
# Inventory fixtures
# ---------------------------------------------------------------------------

PART_FIXTURES = [
    {
        "id": "TEST-PART-VLT-COMP-ZERO",
        "sku": "TEST-CMP-VLT-15T-R32",
        "name": "AC Compressor — Voltas 1.5T R32 Inverter Rotary (Synthetic, Zero Stock)",
        "category": "AC",
        "compatible_brands": ["Voltas"],
        "compatible_models": ["183V Vectra Elite 1.5T"],
        "available_quantity": 0,
        "min_stock_threshold": 2,
        "unit_price_inr": 7850.0,
        "warehouse_location": "Bengaluru Central Depot (Test Fixture)",
        "supplier": SUPPLIERS["deccan"],
    },
    {
        # Compatibility is asserted with the real schema columns: the same
        # brand + model strings as the zero-stock OEM compressor. It is a
        # synthetic OEM-equivalent alternative, not a new relationship table.
        "id": "TEST-PART-VLT-COMP-ALT",
        "sku": "TEST-CMP-VLT-15T-ALT",
        "name": "AC Compressor — Voltas 1.5T R32 Rotary, OEM-equivalent alternative (Synthetic)",
        "category": "AC",
        "compatible_brands": ["Voltas"],
        "compatible_models": ["183V Vectra Elite 1.5T"],
        "available_quantity": 4,
        "min_stock_threshold": 2,
        "unit_price_inr": 7420.0,
        "warehouse_location": "Bengaluru Central Depot (Test Fixture)",
        "supplier": SUPPLIERS["deccan"],
    },
    {
        "id": "TEST-PART-VLT-FAN-MOTOR",
        "sku": "TEST-MTR-VLT-15W-FAN",
        "name": "Voltas 1.5T Split AC Outdoor Fan Motor (Synthetic)",
        "category": "AC",
        "compatible_brands": ["Voltas"],
        "compatible_models": ["183V Vectra Elite 1.5T"],
        "available_quantity": 3,
        "min_stock_threshold": 2,
        "unit_price_inr": 2350.0,
        "warehouse_location": "Bengaluru Central Depot (Test Fixture)",
        "supplier": SUPPLIERS["apex"],
    },
    {
        "id": "TEST-PART-VLT-INV-PCB",
        "sku": "TEST-PCB-VLT-15T-OUT",
        "name": "Voltas 183V Outdoor Inverter PCB Assembly (Synthetic, Zero Stock)",
        "category": "AC",
        "compatible_brands": ["Voltas"],
        "compatible_models": ["183V Vectra Elite 1.5T"],
        "available_quantity": 0,
        "min_stock_threshold": 1,
        "unit_price_inr": 5400.0,
        "warehouse_location": "Bengaluru Central Depot (Test Fixture)",
        "supplier": SUPPLIERS["apex"],
    },
    {
        "id": "TEST-PART-UNI-CAPACITOR",
        "sku": "TEST-CAP-UNI-35UF-AC",
        "name": "Universal 35uF AC Dual Run Capacitor (Synthetic)",
        "category": "AC",
        "compatible_brands": ["Voltas", "Daikin", "Blue Star"],
        "compatible_models": [
            "183V Vectra Elite 1.5T",
            "MTKL50U 1.5T",
            "3W18LA 1.5T",
        ],
        "available_quantity": 6,
        "min_stock_threshold": 4,
        "unit_price_inr": 480.0,
        "warehouse_location": "Bengaluru Central Depot (Test Fixture)",
        "supplier": SUPPLIERS["kaveri"],
    },
]


# ---------------------------------------------------------------------------
# Job fixtures — one per end-to-end scenario
# ---------------------------------------------------------------------------


def _job(
    job_id: str,
    title: str,
    reported_issue: str,
    status: str,
    priority: str,
    customer: dict,
    scheduled_slot: str,
) -> dict:
    return {
        "id": job_id,
        "title": title,
        "reported_issue": reported_issue,
        "status": status,
        "priority": priority,
        "appliance": dict(APPLIANCE_AC_VOLTAS),
        "customer": customer,
        "assigned_technician": TECHNICIANS["tech-01"],
        "scheduled_slot": scheduled_slot,
        "sla_deadline_iso": "2026-12-07T18:00:00+05:30",
        "updated_at_iso": FIXTURE_TIMESTAMP_ISO,
    }


JOB_FIXTURES = [
    _job(
        "TEST-JOB-01-HAPPY",
        "Split AC not cooling — compressor shortage, full repair workflow",
        "Indoor unit blows ambient air; outdoor compressor trips after two minutes.",
        "ASSIGNED",
        "URGENT",
        CUSTOMERS["c01"],
        "Today, 10:00 AM – 12:00 PM",
    ),
    _job(
        "TEST-JOB-02-REGIONAL",
        "Regional language conversation — assigned AC compressor repair",
        "Technician reported in a regional language (e.g. Gujarati) that the AC is not cooling and the compressor is faulty.",
        "ASSIGNED",
        "HIGH",
        CUSTOMERS["c02"],
        "Today, 11:30 AM – 01:30 PM",
    ),
    _job(
        "TEST-JOB-03-STOCK",
        "AC compressor required — compatible part available in depot",
        "Intermittent cooling; compatible compressor is in stock so no purchase is required.",
        "INCOMPLETE_PART_REQUIRED",
        "STANDARD",
        CUSTOMERS["c03"],
        "Tomorrow, 03:00 PM – 05:00 PM",
    ),
    _job(
        "TEST-JOB-04-AMBIGUOUS",
        "AC compressor failure — multiple compatible compressors found",
        "Technician described a faulty compressor; two compatible SKUs need clarification.",
        "ASSIGNED",
        "HIGH",
        CUSTOMERS["c04"],
        "Today, 02:00 PM – 04:00 PM",
    ),
    _job(
        "TEST-JOB-05-REJECT",
        "AC compressor short — awaiting manager rejection decision",
        "Compressor is out of stock; purchase request is pending for manager rejection.",
        "AWAITING_APPROVAL",
        "HIGH",
        CUSTOMERS["c05"],
        "Today, 09:30 AM – 11:30 AM",
    ),
    _job(
        "TEST-JOB-06-DUPLICATE",
        "AC compressor short — duplicate purchase request guard",
        "A pending purchase request already exists for the required compressor.",
        "AWAITING_APPROVAL",
        "HIGH",
        CUSTOMERS["c06"],
        "Tomorrow, 10:00 AM – 12:00 PM",
    ),
    _job(
        "TEST-JOB-07-VOICE",
        "Active AC repair — live voice-session and reconnect testing",
        "Active job assigned to the demo technician with no pending approval blockers.",
        "IN_PROGRESS",
        "STANDARD",
        CUSTOMERS["c07"],
        "Today, 04:00 PM – 06:00 PM",
    ),
    _job(
        "TEST-JOB-08-UNAUTHORIZED",
        "AC compressor short — technician attempts manager-only approval",
        "Pending purchase request used to verify technician cannot approve it.",
        "AWAITING_APPROVAL",
        "HIGH",
        CUSTOMERS["c08"],
        "Today, 12:00 PM – 02:00 PM",
    ),
]


# ---------------------------------------------------------------------------
# Visit / stock-check / purchase-request / audit fixtures
# ---------------------------------------------------------------------------


def _visit(
    visit_id: str,
    job_id: str,
    part: dict,
    quantity: int,
    reason: str,
    diagnosis: str,
) -> dict:
    return {
        "id": visit_id,
        "job_id": job_id,
        "technician_id": TECHNICIANS["tech-01"]["id"],
        "technician_name": TECHNICIANS["tech-01"]["name"],
        "visit_date_time_iso": FIXTURE_TIMESTAMP_ISO,
        "outcome": "INCOMPLETE",
        "work_performed": "Inspected outdoor unit and compressor wiring.",
        "observations": "Compressor does not start; replacement part required.",
        "diagnosis": diagnosis,
        "incomplete_reason": reason,
        "required_part_sku": part["sku"],
        "required_part_name": part["name"],
        "required_quantity": quantity,
        "additional_notes": "Synthetic test fixture — not a real customer visit.",
        "recorded_at": FIXTURE_TIMESTAMP,
    }


_ZERO_COMP = next(p for p in PART_FIXTURES if p["id"] == "TEST-PART-VLT-COMP-ZERO")
_ALT_COMP = next(p for p in PART_FIXTURES if p["id"] == "TEST-PART-VLT-COMP-ALT")

VISIT_FIXTURES = [
    _visit(
        "TEST-VR-03-STOCK",
        "TEST-JOB-03-STOCK",
        _ALT_COMP,
        1,
        "Compatible compressor in stock but not yet fitted.",
        "Compressor replacement required; depot stock verified.",
    ),
    _visit(
        "TEST-VR-05-REJECT",
        "TEST-JOB-05-REJECT",
        _ZERO_COMP,
        1,
        "OEM compressor out of stock.",
        "Compressor failure confirmed; replacement unavailable.",
    ),
    _visit(
        "TEST-VR-06-DUPLICATE",
        "TEST-JOB-06-DUPLICATE",
        _ZERO_COMP,
        1,
        "OEM compressor out of stock.",
        "Compressor failure confirmed; purchase already pending.",
    ),
    _visit(
        "TEST-VR-08-UNAUTHORIZED",
        "TEST-JOB-08-UNAUTHORIZED",
        _ZERO_COMP,
        1,
        "OEM compressor out of stock.",
        "Compressor failure confirmed; approval permission check pending.",
    ),
]

CHECK_FIXTURES = [
    {
        "id": "TEST-IC-03-STOCK",
        "job_id": "TEST-JOB-03-STOCK",
        "visit_id": "TEST-VR-03-STOCK",
        "part_id": _ALT_COMP["id"],
        "quantity": 1,
    },
    {
        "id": "TEST-IC-05-REJECT",
        "job_id": "TEST-JOB-05-REJECT",
        "visit_id": "TEST-VR-05-REJECT",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
    {
        "id": "TEST-IC-06-DUPLICATE",
        "job_id": "TEST-JOB-06-DUPLICATE",
        "visit_id": "TEST-VR-06-DUPLICATE",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
    {
        "id": "TEST-IC-08-UNAUTHORIZED",
        "job_id": "TEST-JOB-08-UNAUTHORIZED",
        "visit_id": "TEST-VR-08-UNAUTHORIZED",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
]

PURCHASE_FIXTURES = [
    {
        "id": "TEST-PR-05-REJECT",
        "job_id": "TEST-JOB-05-REJECT",
        "visit_id": "TEST-VR-05-REJECT",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
    {
        "id": "TEST-PR-06-DUPLICATE",
        "job_id": "TEST-JOB-06-DUPLICATE",
        "visit_id": "TEST-VR-06-DUPLICATE",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
    {
        "id": "TEST-PR-08-UNAUTHORIZED",
        "job_id": "TEST-JOB-08-UNAUTHORIZED",
        "visit_id": "TEST-VR-08-UNAUTHORIZED",
        "part_id": _ZERO_COMP["id"],
        "quantity": 1,
    },
]

AUDIT_FIXTURES = [
    {
        "id": "TEST-AUD-03",
        "job_id": "TEST-JOB-03-STOCK",
        "actor_name": TECHNICIANS["tech-01"]["name"],
        "actor_role": "technician",
        "channel": "TECHNICIAN_UI",
        "action": "check_stock",
        "outcome": "SUCCESS",
        "summary": "Synthetic fixture: verified compatible compressor in depot stock.",
        "timestamp": FIXTURE_TIMESTAMP,
    },
    {
        "id": "TEST-AUD-05",
        "job_id": "TEST-JOB-05-REJECT",
        "actor_name": TECHNICIANS["tech-01"]["name"],
        "actor_role": "technician",
        "channel": "TECHNICIAN_UI",
        "action": "create_purchase_request",
        "outcome": "SUCCESS",
        "summary": "Synthetic fixture: created purchase request awaiting manager rejection.",
        "timestamp": FIXTURE_TIMESTAMP,
    },
    {
        "id": "TEST-AUD-06",
        "job_id": "TEST-JOB-06-DUPLICATE",
        "actor_name": TECHNICIANS["tech-01"]["name"],
        "actor_role": "technician",
        "channel": "TECHNICIAN_UI",
        "action": "create_purchase_request",
        "outcome": "SUCCESS",
        "summary": "Synthetic fixture: created the pending request used for duplicate testing.",
        "timestamp": FIXTURE_TIMESTAMP,
    },
    {
        "id": "TEST-AUD-08",
        "job_id": "TEST-JOB-08-UNAUTHORIZED",
        "actor_name": TECHNICIANS["tech-01"]["name"],
        "actor_role": "technician",
        "channel": "TECHNICIAN_UI",
        "action": "create_purchase_request",
        "outcome": "SUCCESS",
        "summary": "Synthetic fixture: pending request for unauthorized-approval testing.",
        "timestamp": FIXTURE_TIMESTAMP,
    },
]


_FIXTURE_IDS = {
    InventoryPart: [item["id"] for item in PART_FIXTURES],
    Job: [item["id"] for item in JOB_FIXTURES],
    VisitReport: [item["id"] for item in VISIT_FIXTURES],
    InventoryCheck: [item["id"] for item in CHECK_FIXTURES],
    PurchaseRequest: [item["id"] for item in PURCHASE_FIXTURES],
    AuditLog: [item["id"] for item in AUDIT_FIXTURES],
    RevisitSchedule: [],
}

_CHILD_MODELS = (
    InventoryCheck,
    AuditLog,
    PurchaseRequest,
    RevisitSchedule,
    VisitReport,
)


def _validate_visit(data: dict) -> None:
    """Run the real visit-rule validator against a fixture before persisting."""
    report = CreateVisitReportRequest(
        technicianId=data["technician_id"],
        technicianName=data["technician_name"],
        visitDateTimeIso=data["visit_date_time_iso"],
        workPerformed=data["work_performed"],
        observations=data["observations"],
        diagnosis=data["diagnosis"],
        outcome=data["outcome"],
        incompleteReason=data["incomplete_reason"],
        requiredPartSku=data["required_part_sku"],
        requiredPartName=data["required_part_name"],
        requiredQuantity=data["required_quantity"],
        additionalNotes=data["additional_notes"],
    )
    errors = validate_visit_report_input(report)
    if errors:
        raise ValueError(f"Invalid test visit fixture {data['id']}: {errors}")


def seed_test_data(db: Session | None = None) -> dict[str, int]:
    """Insert missing test fixtures. Existing records are never modified."""
    owns_session = db is None
    session = db if db is not None else SessionLocal()
    created = {
        "parts": 0,
        "jobs": 0,
        "visits": 0,
        "checks": 0,
        "purchase_requests": 0,
        "audits": 0,
    }
    try:
        for data in PART_FIXTURES:
            if session.get(InventoryPart, data["id"]) is None:
                session.add(InventoryPart(**data))
                created["parts"] += 1

        for data in JOB_FIXTURES:
            if session.get(Job, data["id"]) is None:
                session.add(Job(**data))
                created["jobs"] += 1
        session.flush()

        parts = {
            part.id: part
            for part in session.scalars(
                select(InventoryPart).where(
                    InventoryPart.id.in_(_FIXTURE_IDS[InventoryPart])
                )
            )
        }
        jobs = {
            job.id: job
            for job in session.scalars(
                select(Job).where(Job.id.in_(_FIXTURE_IDS[Job]))
            )
        }

        for data in VISIT_FIXTURES:
            _validate_visit(data)
            job = jobs[data["job_id"]]
            part = next(
                (
                    candidate
                    for candidate in parts.values()
                    if candidate.sku == data["required_part_sku"]
                ),
                None,
            )
            if part is None or not part_is_compatible(part, job):
                raise ValueError(
                    f"Test visit {data['id']} references an incompatible part."
                )
            if session.get(VisitReport, data["id"]) is None:
                session.add(VisitReport(**data))
                created["visits"] += 1

        session.flush()

        for data in CHECK_FIXTURES:
            job = jobs[data["job_id"]]
            part = parts[data["part_id"]]
            if not part_is_compatible(part, job):
                raise ValueError(
                    f"Test stock check {data['id']} references an incompatible part."
                )
            stock = calculate_stock_result(
                job, part, part.sku, part.name, data["quantity"]
            )
            details = {
                **stock,
                "visitReportId": data["visit_id"],
                "checkedAtIso": FIXTURE_TIMESTAMP_ISO,
            }
            if session.get(InventoryCheck, data["id"]) is None:
                session.add(
                    InventoryCheck(
                        id=data["id"],
                        job_id=data["job_id"],
                        visit_report_id=data["visit_id"],
                        details=details,
                        checked_at_iso=FIXTURE_TIMESTAMP_ISO,
                    )
                )
                created["checks"] += 1

        for data in PURCHASE_FIXTURES:
            job = jobs[data["job_id"]]
            part = parts[data["part_id"]]
            if not part_is_compatible(part, job):
                raise ValueError(
                    f"Test purchase request {data['id']} references an incompatible part."
                )
            stock = calculate_stock_result(
                job, part, part.sku, part.name, data["quantity"]
            )
            shortage = stock["shortageQuantity"]
            if session.get(PurchaseRequest, data["id"]) is None:
                session.add(
                    PurchaseRequest(
                        id=data["id"],
                        job_id=data["job_id"],
                        visit_report_id=data["visit_id"],
                        part_id=part.id,
                        part_sku=part.sku,
                        part_name=part.name,
                        required_quantity=data["quantity"],
                        available_quantity=stock["availableQuantity"],
                        shortage_quantity=shortage,
                        unit_price_inr=part.unit_price_inr,
                        total_amount_inr=round(shortage * part.unit_price_inr, 2),
                        status="PENDING_APPROVAL",
                        requested_at=FIXTURE_TIMESTAMP,
                    )
                )
                created["purchase_requests"] += 1

        for data in AUDIT_FIXTURES:
            if session.get(AuditLog, data["id"]) is None:
                session.add(AuditLog(**data))
                created["audits"] += 1

        session.commit()
        return created
    except Exception:
        session.rollback()
        raise
    finally:
        if owns_session:
            session.close()


def reset_test_data(db: Session | None = None) -> dict[str, int]:
    """Delete only dedicated test fixtures; demo/production rows are untouched."""
    owns_session = db is None
    session = db if db is not None else SessionLocal()
    removed: dict[str, int] = {}
    job_ids = [item["id"] for item in JOB_FIXTURES]
    try:
        for model in _CHILD_MODELS:
            count = session.execute(
                delete(model).where(model.job_id.in_(job_ids))
            ).rowcount
            fixture_ids = _FIXTURE_IDS.get(model, [])
            if fixture_ids:
                count += session.execute(
                    delete(model).where(model.id.in_(fixture_ids))
                ).rowcount
            removed[model.__tablename__] = count

        removed[Job.__tablename__] = session.execute(
            delete(Job).where(Job.id.in_(job_ids))
        ).rowcount
        removed[InventoryPart.__tablename__] = session.execute(
            delete(InventoryPart).where(
                InventoryPart.id.in_(_FIXTURE_IDS[InventoryPart])
            )
        ).rowcount
        session.commit()
        return removed
    except Exception:
        session.rollback()
        raise
    finally:
        if owns_session:
            session.close()


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Seed FixFlow with deterministic end-to-end test fixtures.",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Delete dedicated test fixtures before seeding them again.",
    )
    args = parser.parse_args(argv)

    Base.metadata.create_all(bind=engine)
    with SessionLocal() as session:
        if args.reset:
            removed = reset_test_data(session)
            print("Removed test fixtures:", removed)
        created = seed_test_data(session)
        print("Created test fixtures:", created)
        print("Fixture job IDs:")
        for job in JOB_FIXTURES:
            print(f"  {job['id']} | {job['status']} | {job['title']}")


if __name__ == "__main__":
    main()
