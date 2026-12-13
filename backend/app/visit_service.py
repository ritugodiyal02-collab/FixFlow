
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.models import (
    AuditLog,
    InventoryCheck,
    InventoryPart,
    Job,
    PurchaseRequest,
    RevisitSchedule,
    VisitReport,
)
from app.schemas import CreateVisitReportRequest, ManagerDecisionRequest
from app.validation import validate_visit_report_input


def new_id(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:8].upper()}"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def add_audit(
    db: Session,
    job_id: str,
    actor_name: str,
    actor_role: str,
    action: str,
    summary: str,
    outcome: str = "SUCCESS",
    channel: str = "TECHNICIAN_UI",
) -> None:
    db.add(
        AuditLog(
            id=new_id("AUD"),
            job_id=job_id,
            actor_name=actor_name,
            actor_role=actor_role,
            channel=channel,
            action=action,
            outcome=outcome,
            summary=summary,
        )
    )

def part_is_compatible(part: InventoryPart, job: Job) -> bool:
    appliance = job.appliance

    if part.category != appliance["category"]:
        return False

    model = appliance["modelNumber"].strip().lower()
    brand = appliance["brand"].strip().lower()

    model_match = any(
        candidate.strip().lower() == "universal"
        or candidate.strip().lower() == model
        or model in candidate.strip().lower()
        or candidate.strip().lower() in model
        for candidate in part.compatible_models
    )

    brand_match = any(
        candidate.strip().lower() in ("universal", brand)
        for candidate in part.compatible_brands
    )

    return model_match or brand_match


def calculate_stock_result(
    job: Job,
    part: InventoryPart | None,
    part_sku: str,
    part_name: str,
    required_quantity: int,
) -> dict:
    available_quantity = part.available_quantity if part else 0
    shortage_quantity = max(0, required_quantity - available_quantity)
    compatible = part_is_compatible(part, job) if part else False
    availability = (
        "IN_STOCK"
        if shortage_quantity == 0
        else "LOW_STOCK"
        if available_quantity > 0
        else "OUT_OF_STOCK"
    )
    part_id = part.id if part else part_sku or new_id("CUSTOM")
    return {
        "partId": part_id,
        "partSku": part.sku if part else part_id,
        "partName": part.name if part else part_name,
        "compatibleModel": job.appliance["modelNumber"],
        "compatibilityVerified": compatible,
        "availability": availability,
        "requiredQuantity": required_quantity,
        "availableQuantity": available_quantity,
        "shortageQuantity": shortage_quantity,
        "quantityOnHand": available_quantity,
        "minStockThreshold": part.min_stock_threshold if part else 1,
        "warehouseLocation": (
            part.warehouse_location if part else "Bengaluru Central Depot"
        ),
    }


def find_or_create_purchase_request(
    db: Session,
    job_id: str,
    visit_report_id: str,
    stock: dict,
    part: InventoryPart | None,
    actor_name: str,
    channel: str = "TECHNICIAN_UI",
) -> tuple[dict | None, bool]:
    shortage = stock["shortageQuantity"]
    if shortage <= 0:
        return None, False

    existing_request = db.scalar(
        select(PurchaseRequest).where(
            PurchaseRequest.job_id == job_id,
            PurchaseRequest.status == "PENDING_APPROVAL",
            or_(
                PurchaseRequest.part_id == stock["partId"],
                PurchaseRequest.part_sku == stock["partSku"],
                PurchaseRequest.part_name == stock["partName"],
            ),
        )
    )
    if existing_request:
        return {
            "id": existing_request.id,
            "status": existing_request.status,
            "partId": existing_request.part_id,
            "partSku": existing_request.part_sku,
            "partName": existing_request.part_name,
            "requiredQuantity": existing_request.required_quantity,
            "availableQuantity": existing_request.available_quantity,
            "shortageQuantity": existing_request.shortage_quantity,
            "quantity": existing_request.shortage_quantity,
            "totalAmountInr": existing_request.total_amount_inr,
        }, True

    unit_price = part.unit_price_inr if part else 2850
    request_id = new_id("PR")
    purchase = PurchaseRequest(
        id=request_id,
        job_id=job_id,
        visit_report_id=visit_report_id,
        part_id=stock["partId"],
        part_sku=stock["partSku"],
        part_name=stock["partName"],
        required_quantity=stock["requiredQuantity"],
        available_quantity=stock["availableQuantity"],
        shortage_quantity=shortage,
        unit_price_inr=unit_price,
        total_amount_inr=round(shortage * unit_price, 2),
        status="PENDING_APPROVAL",
    )
    db.add(purchase)
    db.flush()
    add_audit(
        db,
        job_id,
        actor_name,
        "technician",
        "create_purchase_request",
        f"Created purchase request {request_id} for {shortage} units of {stock['partName']}.",
        channel=channel,
    )
    return {
        "id": request_id,
        "status": "PENDING_APPROVAL",
        "partId": stock["partId"],
        "partSku": stock["partSku"],
        "partName": stock["partName"],
        "requiredQuantity": stock["requiredQuantity"],
        "availableQuantity": stock["availableQuantity"],
        "shortageQuantity": shortage,
        "quantity": shortage,
        "totalAmountInr": purchase.total_amount_inr,
    }, False


def check_stock_for_job(
    db: Session,
    job_id: str,
    part_sku: str,
    quantity: int,
    actor_name: str,
) -> dict:
    try:
        job = db.get(Job, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        if not 1 <= quantity <= 20:
            raise HTTPException(status_code=422, detail="Quantity must be between 1 and 20.")
        part = db.scalar(
            select(InventoryPart).where(
                or_(InventoryPart.sku == part_sku, InventoryPart.id == part_sku)
            )
        )
        if part is None:
            raise HTTPException(status_code=404, detail="Inventory part not found.")
        stock = calculate_stock_result(job, part, part_sku, part.name, quantity)
        timestamp = now_iso()
        latest_visit = db.scalar(
            select(VisitReport)
            .where(VisitReport.job_id == job_id)
            .order_by(VisitReport.recorded_at.desc())
            .limit(1)
        )
        if latest_visit:
            db.add(
                InventoryCheck(
                    id=new_id("IC"),
                    job_id=job_id,
                    visit_report_id=latest_visit.id,
                    details={**stock, "visitReportId": latest_visit.id, "checkedAtIso": timestamp},
                    checked_at_iso=timestamp,
                )
            )
        add_audit(
            db,
            job_id,
            actor_name,
            "technician",
            "check_stock",
            f"Checked {part.name}: {stock['availableQuantity']} available, {stock['shortageQuantity']} required from procurement.",
            channel="VOICE_AGENT",
        )
        db.commit()
        return {**stock, "checkedAtIso": timestamp}
    except Exception:
        db.rollback()
        raise


def create_purchase_request_for_job(
    db: Session,
    job_id: str,
    part_sku: str,
    quantity: int,
    actor_name: str,
) -> dict:
    try:
        job = db.get(Job, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        if job.status == "COMPLETED":
            raise HTTPException(status_code=409, detail="Completed jobs cannot request parts.")
        if not 1 <= quantity <= 20:
            raise HTTPException(status_code=422, detail="Quantity must be between 1 and 20.")
        visit = db.scalar(
            select(VisitReport)
            .where(VisitReport.job_id == job_id)
            .order_by(VisitReport.recorded_at.desc())
            .limit(1)
        )
        if visit is None:
            raise HTTPException(
                status_code=409,
                detail="Record a visit report before requesting parts for this job.",
            )
        part = db.scalar(
            select(InventoryPart).where(
                or_(InventoryPart.sku == part_sku, InventoryPart.id == part_sku)
            )
        )
        if part is None:
            raise HTTPException(status_code=404, detail="Inventory part not found.")

        stock = calculate_stock_result(job, part, part_sku, part.name, quantity)
        if not stock["compatibilityVerified"]:
            raise HTTPException(status_code=422, detail="Part is not compatible with this appliance.")
        if stock["shortageQuantity"] <= 0:
            raise HTTPException(status_code=409, detail="Sufficient stock is available; no purchase request is needed.")
        if visit.required_part_sku and visit.required_part_sku not in (part.sku, part.id):
            raise HTTPException(status_code=409, detail="Part does not match the latest visit report.")

        result, duplicate_prevented = find_or_create_purchase_request(
            db, job_id, visit.id, stock, part, actor_name, channel="VOICE_AGENT"
        )
        old_status = job.status
        job.status = "AWAITING_APPROVAL"
        job.updated_at_iso = now_iso()
        if old_status != job.status:
            add_audit(
                db,
                job_id,
                actor_name,
                "technician",
                "update_job_status",
                f"Job status changed from {old_status} to AWAITING_APPROVAL: purchase request pending manager review.",
                channel="VOICE_AGENT",
            )
        db.commit()
        db.refresh(job)
        return {
            "purchaseRequest": result,
            "duplicatePrevented": duplicate_prevented,
            "job": {"id": job.id, "status": job.status, "updatedAtIso": job.updated_at_iso},
        }
    except Exception:
        db.rollback()
        raise


def completion_blockers(db: Session, job_id: str) -> list[str]:
    latest_visit = db.scalar(
        select(VisitReport)
        .where(VisitReport.job_id == job_id)
        .order_by(VisitReport.recorded_at.desc())
        .limit(1)
    )
    blockers = []
    if latest_visit is None or latest_visit.outcome != "COMPLETED":
        blockers.append("Latest persisted visit does not verify a completed repair.")
    pending_request = db.scalar(
        select(PurchaseRequest.id)
        .where(
            PurchaseRequest.job_id == job_id,
            PurchaseRequest.status == "PENDING_APPROVAL",
        )
        .limit(1)
    )
    if pending_request:
        blockers.append(f"Purchase request {pending_request} is still awaiting manager approval.")
    return blockers


def close_revisit_if_completed(db: Session, job_id: str) -> None:
    db.execute(
        update(RevisitSchedule)
        .where(RevisitSchedule.job_id == job_id, RevisitSchedule.status == "CONFIRMED")
        .values(status="COMPLETED", updated_at_iso=now_iso())
    )


def update_job_status_for_technician(
    db: Session,
    job_id: str,
    status: str,
    reason: str,
    actor_name: str,
) -> dict:
    allowed = {
        "ASSIGNED": {"IN_PROGRESS"},
        "IN_PROGRESS": {"INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL"},
        "INCOMPLETE_PART_REQUIRED": {"IN_PROGRESS", "AWAITING_APPROVAL"},
        "AWAITING_APPROVAL": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED"},
        "REVISIT_SCHEDULED": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL"},
    }
    try:
        job = db.get(Job, job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found.")
        target = status.strip().upper()
        current = job.status
        if target == "COMPLETED":
            blockers = completion_blockers(db, job_id)
            if blockers:
                raise HTTPException(status_code=409, detail={"completionBlockers": blockers})
            if current not in ("IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "REVISIT_SCHEDULED"):
                raise HTTPException(status_code=409, detail=f"Cannot complete a job from {current}.")
            close_revisit_if_completed(db, job_id)
        elif target not in allowed.get(current, set()):
            raise HTTPException(status_code=409, detail=f"Job status cannot transition from {current} to {target}.")
        if target == "AWAITING_APPROVAL":
            pending_request = db.scalar(
                select(PurchaseRequest.id)
                .where(
                    PurchaseRequest.job_id == job_id,
                    PurchaseRequest.status == "PENDING_APPROVAL",
                )
                .limit(1)
            )
            if pending_request is None:
                raise HTTPException(status_code=409, detail="No pending purchase request exists for manager approval.")
        cleaned_reason = reason.strip()
        if len(cleaned_reason) < 5:
            raise HTTPException(status_code=422, detail="A status-change reason of at least 5 characters is required.")
        job.status = target
        job.updated_at_iso = now_iso()
        add_audit(
            db,
            job_id,
            actor_name,
            "technician",
            "update_job_status",
            f"Job status changed from {current} to {target}: {cleaned_reason}",
            channel="VOICE_AGENT",
        )
        db.commit()
        db.refresh(job)
        return {"id": job.id, "status": job.status, "updatedAtIso": job.updated_at_iso}
    except Exception:
        db.rollback()
        raise


def submit_visit_report(
    db: Session,
    job_id: str,
    report: CreateVisitReportRequest,
    channel: str = "TECHNICIAN_UI",
    confirmation_key: str | None = None,
) -> dict:
    errors = validate_visit_report_input(report)

    # A confirmation is single-use. Replaying the same confirmation must not
    # create a second visit report.
    if confirmation_key:
        already_saved = db.scalar(
            select(VisitReport.id).where(
                VisitReport.confirmation_key == confirmation_key
            )
        )
        if already_saved:
            raise HTTPException(
                status_code=409,
                detail=f"Visit {already_saved} was already saved from this confirmation.",
            )

    if errors:
        raise HTTPException(
            status_code=422,
            detail={
                "code": "VALIDATION_ERROR",
                "fields": errors,
            },
        )

    try:
        job = db.get(Job, job_id)

        if not job:
            raise HTTPException(status_code=404, detail="Job not found.")

        assigned_technician = job.assigned_technician

        if assigned_technician["id"] != report.technician_id:
            raise HTTPException(
                status_code=403,
                detail="Technician is not assigned to this job.",
            )

        visit_id = new_id("VR")
        timestamp = now_iso()

        visit = VisitReport(
            id=visit_id,
            job_id=job_id,
            technician_id=report.technician_id,
            technician_name=report.technician_name,
            visit_date_time_iso=report.visit_date_time_iso,
            customer_complaint=(report.customer_complaint or "").strip() or None,
            visit_start_iso=report.visit_start_iso,
            visit_end_iso=report.visit_end_iso,
            parts_used=list(report.parts_used or []),
            pending_actions=list(report.pending_actions or []),
            submitted_at_iso=timestamp,
            confirmation_key=confirmation_key,
            outcome=report.outcome,
            work_performed=report.work_performed.strip(),
            observations=report.observations.strip(),
            diagnosis=report.diagnosis.strip(),
            incomplete_reason=report.incomplete_reason,
            required_part_sku=report.required_part_sku,
            required_part_name=report.required_part_name,
            required_quantity=(
                int(report.required_quantity)
                if report.required_quantity is not None
                else None
            ),
            additional_notes=report.additional_notes,
        )

        db.add(visit)
        db.flush()

        add_audit(
            db,
            job_id,
            report.technician_name,
            "technician",
            "record_visit",
            f"Technician recorded visit {visit_id}.",
            channel=channel,
        )

        inventory_result = None
        purchase_result = None
        duplicate_prevented = False

        if (
            report.outcome == "INCOMPLETE"
            and report.required_part_name
            and report.required_quantity is not None
        ):
            part = db.scalar(
                select(InventoryPart).where(
                    or_(
                        InventoryPart.id == (report.required_part_sku or ""),
                        InventoryPart.sku == (report.required_part_sku or ""),
                        InventoryPart.name.ilike(report.required_part_name.strip()),
                    )
                )
            )

            required_quantity = int(report.required_quantity)
            part_sku = part.sku if part else report.required_part_sku or ""
            part_name = part.name if part else report.required_part_name
            stock = calculate_stock_result(
                job, part, part_sku, part_name, required_quantity
            )
            inventory_result = {
                **stock,
                "visitReportId": visit_id,
                "checkedAtIso": timestamp,
            }

            db.add(
                InventoryCheck(
                    id=new_id("IC"),
                    job_id=job_id,
                    visit_report_id=visit_id,
                    details=inventory_result,
                    checked_at_iso=timestamp,
                )
            )

            add_audit(
                db,
                job_id,
                report.technician_name,
                "technician",
                "check_stock",
                (
                    f"Checked {part_name}: {stock['availableQuantity']} available, "
                    f"{stock['shortageQuantity']} required from procurement."
                ),
                channel=channel,
            )
            purchase_result, duplicate_prevented = find_or_create_purchase_request(
                db,
                job_id,
                visit_id,
                stock,
                part,
                report.technician_name,
                channel=channel,
            )

        has_pending_request = db.scalar(
            select(PurchaseRequest.id)
            .where(
                PurchaseRequest.job_id == job_id,
                PurchaseRequest.status == "PENDING_APPROVAL",
            )
            .limit(1)
        ) is not None
        if report.outcome == "COMPLETED":
            if has_pending_request:
                raise HTTPException(
                    status_code=409,
                    detail="A purchase request is still awaiting manager approval.",
                )
            target_status = "COMPLETED"
        elif has_pending_request:
            target_status = "AWAITING_APPROVAL"
        elif report.outcome == "FURTHER_DIAGNOSIS_REQUIRED":
            target_status = "IN_PROGRESS"
        elif purchase_result:
            target_status = "AWAITING_APPROVAL"
        else:
            target_status = "INCOMPLETE_PART_REQUIRED"

        allowed_transitions = {
            "ASSIGNED": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL", "COMPLETED"},
            "IN_PROGRESS": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL", "COMPLETED"},
            "INCOMPLETE_PART_REQUIRED": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL", "COMPLETED"},
            "AWAITING_APPROVAL": {"AWAITING_APPROVAL"},
            "REVISIT_SCHEDULED": {"IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL", "COMPLETED"},
            "COMPLETED": {"COMPLETED"},
        }
        if target_status not in allowed_transitions.get(job.status, set()):
            raise HTTPException(
                status_code=409,
                detail=f"Job status cannot transition from {job.status} to {target_status}.",
            )
        previous_status = job.status
        job.status = target_status
        if target_status == "COMPLETED":
            close_revisit_if_completed(db, job_id)
        if previous_status != target_status:
            add_audit(
                db,
                job_id,
                report.technician_name,
                "technician",
                "update_job_status",
                f"Job status changed from {previous_status} to {target_status} after visit report.",
                channel=channel,
            )

        job.updated_at_iso = timestamp

        db.commit()

        return {
            "visitReport": {
                "id": visit_id,
                "jobId": job_id,
                "technicianId": report.technician_id,
                "technicianName": report.technician_name,
                "visitDateTimeIso": report.visit_date_time_iso,
                "customerComplaint": visit.customer_complaint,
                "visitStartIso": visit.visit_start_iso,
                "visitEndIso": visit.visit_end_iso,
                "partsUsed": visit.parts_used,
                "pendingActions": visit.pending_actions,
                "submittedAtIso": visit.submitted_at_iso,
                "outcome": report.outcome,
                "workPerformed": report.work_performed,
                "observations": report.observations,
                "diagnosis": report.diagnosis,
                "incompleteReason": report.incomplete_reason,
                "requiredPartSku": report.required_part_sku,
                "requiredPartName": report.required_part_name,
                "requiredQuantity": report.required_quantity,
                "additionalNotes": report.additional_notes,
                "recordedAtIso": timestamp,
                "sourceChannel": channel,
            },
            "inventoryCheck": inventory_result,
            "purchaseRequest": purchase_result,
            "duplicatePurchaseRequestPrevented": duplicate_prevented,
            "jobDetail": {
                "job": {
                    "id": job.id,
                    "status": job.status,
                    "updatedAtIso": job.updated_at_iso,
                },
                "visitReports": [visit_id],
            },
        }

    except Exception:
        db.rollback()
        raise


def decide_purchase_request(
    db: Session,
    request_id: str,
    decision: ManagerDecisionRequest,
) -> dict:
    try:
        purchase = db.get(PurchaseRequest, request_id)

        if not purchase:
            raise HTTPException(
                status_code=404,
                detail="Purchase request not found.",
            )

        if not decision.manager_id.strip() or not decision.manager_name.strip():
            raise HTTPException(
                status_code=422,
                detail="Manager ID and name are required.",
            )

        action = decision.decision.strip().upper()

        if action not in ("APPROVE", "REJECT"):
            raise HTTPException(
                status_code=422,
                detail="Decision must be APPROVE or REJECT.",
            )

        note = (decision.note or "").strip()

        if action == "REJECT" and len(note) < 3:
            raise HTTPException(
                status_code=422,
                detail="A rejection reason of at least 3 characters is required.",
            )

        new_status = "APPROVED" if action == "APPROVE" else "REJECTED"

        # Conditional update prevents a request from being decided twice.
        timestamp = now_iso()
        result = db.execute(
            update(PurchaseRequest)
            .where(
                PurchaseRequest.id == request_id,
                PurchaseRequest.status == "PENDING_APPROVAL",
            )
            .values(
                status=new_status,
                decided_by_manager_id=decision.manager_id.strip(),
                decided_by_manager_name=decision.manager_name.strip(),
                decided_at_iso=timestamp,
                decision_note=note or None,
            )
        )

        if result.rowcount != 1:
            raise HTTPException(
                status_code=409,
                detail="Purchase request has already been decided.",
            )

        job = db.get(Job, purchase.job_id)

        if not job:
            raise HTTPException(
                status_code=404,
                detail="Associated job not found.",
            )

        # Preserve terminal or already scheduled job states.
        if job.status not in ("COMPLETED", "REVISIT_SCHEDULED"):
            another_pending_request = db.scalar(
                select(PurchaseRequest.id)
                .where(
                    PurchaseRequest.job_id == job.id,
                    PurchaseRequest.status == "PENDING_APPROVAL",
                )
                .limit(1)
            )

            job.status = (
                "AWAITING_APPROVAL"
                if another_pending_request
                else "INCOMPLETE_PART_REQUIRED"
            )

        job.updated_at_iso = now_iso()

        add_audit(
            db=db,
            job_id=job.id,
            actor_name=decision.manager_name.strip(),
            actor_role="manager",
            action=(
                "approve_purchase_request"
                if action == "APPROVE"
                else "reject_purchase_request"
            ),
            summary=(
                f"Manager {decision.manager_name.strip()} "
                f"{action.lower()}d purchase request {request_id}."
            ),
            channel="MANAGER_UI",
        )

        db.commit()
        db.refresh(purchase)

        return {
            "id": purchase.id,
            "jobId": purchase.job_id,
            "status": purchase.status,
            "decidedByManagerId": purchase.decided_by_manager_id,
            "decisionNote": purchase.decision_note,
            "jobStatus": job.status,
        }

    except Exception:
        db.rollback()
        raise
