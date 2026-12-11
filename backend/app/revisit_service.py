"""Persisted revisit scheduling for the FixFlow demo.

The slot catalogue is deterministic and synthetic, matching the mock-mode
schedule. Persisting confirmed revisits keeps the technician and manager views
honest without integrating a real calendar.
"""

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import InventoryCheck, Job, PurchaseRequest, RevisitSchedule
from app.schemas import ScheduleRevisitRequest
from app.visit_service import add_audit, new_id, now_iso


SLOT_TEMPLATES = [
    {
        "id": "SLOT-2026-12-07-AM1",
        "dateLabel": "Mon, 7 Dec",
        "timeWindow": "10:00 AM – 12:00 PM",
        "startIso": "2026-12-07T10:00:00+05:30",
        "endIso": "2026-12-07T12:00:00+05:30",
        "defaultAvailable": True,
        "defaultUnavailableReason": None,
    },
    {
        "id": "SLOT-2026-12-07-PM1",
        "dateLabel": "Mon, 7 Dec",
        "timeWindow": "02:00 PM – 04:00 PM",
        "startIso": "2026-12-07T14:00:00+05:30",
        "endIso": "2026-12-07T16:00:00+05:30",
        "defaultAvailable": False,
        "defaultUnavailableReason": "Technician route occupied (synthetic schedule)",
    },
    {
        "id": "SLOT-2026-12-07-PM2",
        "dateLabel": "Mon, 7 Dec",
        "timeWindow": "04:30 PM – 06:30 PM",
        "startIso": "2026-12-07T16:30:00+05:30",
        "endIso": "2026-12-07T18:30:00+05:30",
        "defaultAvailable": True,
        "defaultUnavailableReason": None,
    },
    {
        "id": "SLOT-2026-12-08-AM1",
        "dateLabel": "Tue, 8 Dec",
        "timeWindow": "09:30 AM – 11:30 AM",
        "startIso": "2026-12-08T09:30:00+05:30",
        "endIso": "2026-12-08T11:30:00+05:30",
        "defaultAvailable": True,
        "defaultUnavailableReason": None,
    },
    {
        "id": "SLOT-2026-12-08-PM1",
        "dateLabel": "Tue, 8 Dec",
        "timeWindow": "02:00 PM – 04:00 PM",
        "startIso": "2026-12-08T14:00:00+05:30",
        "endIso": "2026-12-08T16:00:00+05:30",
        "defaultAvailable": True,
        "defaultUnavailableReason": None,
    },
]

_SLOTS_BY_ID = {slot["id"]: slot for slot in SLOT_TEMPLATES}


def revisit_to_dict(revisit: RevisitSchedule) -> dict:
    return {
        "id": revisit.id,
        "jobId": revisit.job_id,
        "slotId": revisit.slot_id,
        "dateLabel": revisit.date_label,
        "timeWindow": revisit.time_window,
        "proposedWindow": revisit.proposed_window,
        "technicianId": revisit.technician_id,
        "technicianName": revisit.technician_name,
        "status": revisit.status,
        "technicianConfirmed": revisit.technician_confirmed,
        "customerConfirmed": revisit.customer_confirmed,
        "customerConfirmationStatus": (
            "SYNTHETIC_CONFIRMED" if revisit.customer_confirmed else "PENDING"
        ),
        "linkedPurchaseRequestId": revisit.linked_purchase_request_id,
        "scheduledAtIso": revisit.scheduled_at_iso,
        "updatedAtIso": revisit.updated_at_iso,
        "notes": revisit.notes,
    }


def _latest_inventory_check(db: Session, job_id: str) -> InventoryCheck | None:
    return db.scalar(
        select(InventoryCheck)
        .where(InventoryCheck.job_id == job_id)
        .order_by(InventoryCheck.checked_at_iso.desc())
        .limit(1)
    )


def _purchase_requests(db: Session, job_id: str) -> list[PurchaseRequest]:
    return list(
        db.scalars(
            select(PurchaseRequest)
            .where(PurchaseRequest.job_id == job_id)
            .order_by(PurchaseRequest.requested_at.desc())
        ).all()
    )


def get_existing_revisit(db: Session, job_id: str) -> RevisitSchedule | None:
    return db.scalar(
        select(RevisitSchedule).where(RevisitSchedule.job_id == job_id)
    )


def evaluate_revisit_eligibility(
    db: Session,
    job: Job,
    existing_revisit: RevisitSchedule | None,
) -> dict:
    if existing_revisit is not None or job.status == "REVISIT_SCHEDULED":
        revisit_id = existing_revisit.id if existing_revisit else "existing"
        return {
            "eligible": False,
            "code": "ALREADY_SCHEDULED",
            "reason": (
                f"A confirmed revisit ({revisit_id}) is already scheduled "
                f"for {job.id}."
            ),
        }

    if job.status == "COMPLETED":
        return {
            "eligible": False,
            "code": "JOB_COMPLETED",
            "reason": (
                "This service job is already completed and does not require "
                "a revisit."
            ),
        }

    requests = _purchase_requests(db, job.id)
    pending = next(
        (request for request in requests if request.status == "PENDING_APPROVAL"),
        None,
    )
    if pending is not None:
        return {
            "eligible": False,
            "code": "PENDING_APPROVAL_BLOCKED",
            "reason": (
                f"Manager approval is required on pending purchase request "
                f"{pending.id} before scheduling a revisit."
            ),
            "linkedPurchaseRequestId": pending.id,
        }

    latest_check = _latest_inventory_check(db, job.id)
    latest_request = requests[0] if requests else None

    if latest_check is not None:
        details = latest_check.details or {}
        if details.get("shortageQuantity") == 0:
            check_visit_id = details.get("visitReportId")
            check_linked_to_newer_visit = (
                latest_request is None
                or not latest_request.visit_report_id
                or latest_request.visit_report_id != check_visit_id
            )
            if check_linked_to_newer_visit or (
                latest_request is not None
                and latest_request.status == "APPROVED"
            ):
                return {
                    "eligible": True,
                    "code": "ELIGIBLE_STOCK_AVAILABLE",
                    "reason": (
                        f"Required spare part ({details.get('partId')}) is "
                        "available in depot stock. Revisit can be scheduled "
                        "without purchase approval."
                    ),
                }

    if latest_request is not None:
        if latest_request.status == "APPROVED":
            return {
                "eligible": True,
                "code": "ELIGIBLE_PART_APPROVED",
                "reason": (
                    f"Purchase request {latest_request.id} is approved by "
                    f"{latest_request.decided_by_manager_id or 'Service Manager'}. "
                    "Select a synthetic slot to schedule the revisit."
                ),
                "linkedPurchaseRequestId": latest_request.id,
            }
        if latest_request.status == "REJECTED":
            return {
                "eligible": False,
                "code": "REJECTED_PURCHASE_BLOCKED",
                "reason": (
                    f"Purchase request {latest_request.id} was rejected. "
                    "Revisit scheduling is blocked against rejected purchase "
                    "requests."
                ),
                "linkedPurchaseRequestId": latest_request.id,
            }

    return {
        "eligible": False,
        "code": "INCOMPLETE_VISIT_REQUIRED",
        "reason": (
            "Submit an incomplete visit report with an in-stock spare part or "
            "obtain manager purchase approval before scheduling a revisit."
        ),
    }


def _booked_slot_ids(db: Session, job: Job) -> set[str]:
    technician_id = job.assigned_technician.get("id")
    revisit_rows = db.scalars(
        select(RevisitSchedule).where(
            RevisitSchedule.status == "CONFIRMED",
            RevisitSchedule.slot_id.is_not(None),
        )
    ).all()
    return {
        revisit.slot_id
        for revisit in revisit_rows
        if revisit.slot_id
        and revisit.technician_id == technician_id
        and revisit.job_id != job.id
    }


def build_revisit_slots(db: Session, job: Job) -> list[dict]:
    booked = _booked_slot_ids(db, job)
    slots = []
    for template in SLOT_TEMPLATES:
        already_booked = template["id"] in booked
        available = bool(template["defaultAvailable"]) and not already_booked
        unavailable_reason = template["defaultUnavailableReason"]
        if already_booked:
            unavailable_reason = (
                f"Booked for another {job.assigned_technician.get('name')} revisit"
            )
        slots.append(
            {
                "id": template["id"],
                "dateLabel": template["dateLabel"],
                "timeWindow": template["timeWindow"],
                "windowLabel": (
                    f"{template['dateLabel']} · {template['timeWindow']}"
                ),
                "startIso": template["startIso"],
                "endIso": template["endIso"],
                "available": available,
                "unavailableReason": unavailable_reason,
            }
        )
    return slots


def get_revisit_availability(db: Session, job_id: str) -> dict:
    job = db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")

    existing = get_existing_revisit(db, job_id)
    eligibility = evaluate_revisit_eligibility(db, job, existing)
    return {
        "eligibility": eligibility,
        "slots": build_revisit_slots(db, job),
    }


def schedule_revisit(
    db: Session,
    job_id: str,
    request: ScheduleRevisitRequest,
) -> dict:
    job = db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")

    existing = get_existing_revisit(db, job_id)
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail=f"A revisit ({existing.id}) is already scheduled for this job.",
        )

    if not request.technician_id.strip() or not request.technician_name.strip():
        raise HTTPException(
            status_code=422,
            detail="Technician identity is required to confirm a revisit.",
        )

    if request.technician_id != job.assigned_technician.get("id"):
        raise HTTPException(
            status_code=403,
            detail="Technician is not assigned to this job.",
        )

    eligibility = evaluate_revisit_eligibility(db, job, existing)
    if not eligibility["eligible"]:
        raise HTTPException(status_code=409, detail=eligibility["reason"])

    slot = _SLOTS_BY_ID.get(request.slot_id.strip())
    if slot is None:
        raise HTTPException(
            status_code=422,
            detail=f'Revisit slot "{request.slot_id}" does not exist.',
        )

    available_ids = {
        item["id"] for item in build_revisit_slots(db, job) if item["available"]
    }
    if slot["id"] not in available_ids:
        raise HTTPException(
            status_code=409,
            detail=f'Revisit slot "{slot["id"]}" is no longer available.',
        )

    timestamp = now_iso()
    revisit = RevisitSchedule(
        id=new_id("RV"),
        job_id=job_id,
        slot_id=slot["id"],
        date_label=slot["dateLabel"],
        time_window=slot["timeWindow"],
        proposed_window=f"{slot['dateLabel']} · {slot['timeWindow']}",
        start_iso=slot["startIso"],
        end_iso=slot["endIso"],
        technician_id=request.technician_id,
        technician_name=request.technician_name,
        status="CONFIRMED",
        technician_confirmed=True,
        # Demo-only synthetic customer confirmation; no message is sent.
        customer_confirmed=True,
        linked_purchase_request_id=eligibility.get(
            "linkedPurchaseRequestId"
        ),
        scheduled_at_iso=timestamp,
        updated_at_iso=timestamp,
        notes=(request.notes or "").strip() or None,
    )
    db.add(revisit)

    previous_status = job.status
    job.status = "REVISIT_SCHEDULED"
    job.updated_at_iso = timestamp

    add_audit(
        db,
        job_id,
        request.technician_name,
        "technician",
        "schedule_revisit",
        (
            f"Revisit {revisit.id} confirmed for {revisit.proposed_window}; "
            f"job status changed from {previous_status} to REVISIT_SCHEDULED."
        ),
        channel="TECHNICIAN_UI",
    )

    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(revisit)
    return revisit_to_dict(revisit)
