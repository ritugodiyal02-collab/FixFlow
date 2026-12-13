
from sqlalchemy import func, select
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
from app.revisit_service import revisit_to_dict
from app.visit_service import part_is_compatible


def job_to_dict(job: Job, db: Session) -> dict:
    pending_request = db.scalar(
        select(PurchaseRequest.id).where(
            PurchaseRequest.job_id == job.id,
            PurchaseRequest.status == "PENDING_APPROVAL",
        ).limit(1)
    )
    confirmed_revisit = db.scalar(
        select(RevisitSchedule).where(
            RevisitSchedule.job_id == job.id,
            RevisitSchedule.status == "CONFIRMED",
        ).limit(1)
    )
    has_approved_parts = db.scalar(
        select(func.count(PurchaseRequest.id)).where(
            PurchaseRequest.job_id == job.id,
            PurchaseRequest.status == "APPROVED",
        )
    ) > 0

    result = {
        "id": job.id,
        "title": job.title,
        "reportedIssue": job.reported_issue,
        "status": job.status,
        "priority": job.priority,
        "appliance": job.appliance,
        "customer": job.customer,
        "assignedTechnician": job.assigned_technician,
        "scheduledSlot": job.scheduled_slot,
        "slaDeadlineIso": job.sla_deadline_iso,
        "updatedAtIso": job.updated_at_iso,
        "pendingPurchaseRequestId": pending_request,
        "hasApprovedParts": has_approved_parts,
        "hasOpenSlaAlert": False,
    }
    if confirmed_revisit is not None:
        result["confirmedRevisitWindow"] = confirmed_revisit.proposed_window
    return result


def inventory_part_to_dict(part: InventoryPart) -> dict:
    return {
        "id": part.id,
        "sku": part.sku,
        "name": part.name,
        "category": part.category,
        "compatibleBrands": part.compatible_brands,
        "compatibleModels": part.compatible_models,
        "availableQuantity": part.available_quantity,
        "minStockThreshold": part.min_stock_threshold,
        "unitPriceInr": part.unit_price_inr,
        "warehouseLocation": part.warehouse_location,
        "supplier": part.supplier,
    }


def visit_report_to_dict(report: VisitReport) -> dict:
    return {
        "id": report.id,
        "jobId": report.job_id,
        "technicianId": report.technician_id,
        "technicianName": report.technician_name,
        "visitDateTimeIso": report.visit_date_time_iso,
        "customerComplaint": report.customer_complaint,
        "visitStartIso": report.visit_start_iso,
        "visitEndIso": report.visit_end_iso,
        "partsUsed": report.parts_used,
        "pendingActions": report.pending_actions,
        "submittedAtIso": report.submitted_at_iso or report.recorded_at.isoformat(),
        "outcome": report.outcome,
        "workPerformed": report.work_performed,
        "observations": report.observations,
        "diagnosis": report.diagnosis,
        "incompleteReason": report.incomplete_reason,
        "requiredPartSku": report.required_part_sku,
        "requiredPartName": report.required_part_name,
        "requiredQuantity": report.required_quantity,
        "additionalNotes": report.additional_notes,
        "recordedAtIso": report.recorded_at.isoformat(),
        "sourceChannel": "TECHNICIAN_UI",
    }


def purchase_request_to_dict(
    purchase: PurchaseRequest,
    job: Job,
    db: Session,
) -> dict:
    visit = db.get(VisitReport, purchase.visit_report_id)
    part = db.get(InventoryPart, purchase.part_id)

    compatible = (
        part_is_compatible(part, job)
        if part is not None
        else False
    )

    supplier = (
        part.supplier
        if part is not None
        else {
            "id": "SUP-GEN-00",
            "name": "Unknown supplier",
            "contactPhone": "",
            "leadTimeDays": 0,
            "quotePrefix": "QT",
        }
    )

    unit_price = purchase.unit_price_inr
    quote_prefix = supplier.get("quotePrefix", "QT")

    return {
        "id": purchase.id,
        "jobId": purchase.job_id,
        "visitReportId": purchase.visit_report_id,
        "jobTitle": job.title,
        "applianceSummary": (
            f"{job.appliance['brand']} "
            f"{job.appliance['modelNumber']} "
            f"({job.appliance['capacityLabel']})"
        ),
        "requestedByTechnicianId": (
            visit.technician_id if visit else ""
        ),
        "requestedByTechnicianName": (
            visit.technician_name if visit else ""
        ),
        "partId": purchase.part_id,
        "partSku": purchase.part_sku,
        "partName": purchase.part_name,
        "requiredQuantity": purchase.required_quantity,
        "availableQuantity": purchase.available_quantity,
        "shortageQuantity": purchase.shortage_quantity,
        "quantity": purchase.shortage_quantity,
        "compatibilityVerified": compatible,
        "compatibleModels": (
            part.compatible_models if part else []
        ),
        "quote": {
            "supplierId": supplier.get("id"),
            "supplierName": supplier.get("name", "Unknown supplier"),
            "supplierContact": supplier.get("contactPhone"),
            "unitPriceInr": unit_price,
            "estimatedLeadTimeDays": supplier.get("leadTimeDays", 0),
            "quoteReference": f"{quote_prefix}-{purchase.id}",
        },
        "totalAmountInr": purchase.total_amount_inr,
        "status": purchase.status,
        "requestedAtIso": purchase.requested_at.isoformat(),
        "decidedByManagerId": purchase.decided_by_manager_id,
        "decidedByManagerName": purchase.decided_by_manager_name,
        "decidedAtIso": purchase.decided_at_iso,
        "decisionNote": purchase.decision_note,
    }


def get_jobs(db: Session, technician_id: str | None = None) -> list[dict]:
    query = select(Job).order_by(Job.updated_at_iso.desc())

    jobs = db.scalars(query).all()

    if technician_id:
        jobs = [
            job for job in jobs
            if job.assigned_technician.get("id") == technician_id
        ]

    return [job_to_dict(job, db) for job in jobs]


def get_inventory_parts(
    db: Session,
    category: str | None = None,
) -> list[dict]:
    query = select(InventoryPart).order_by(InventoryPart.name)

    if category:
        query = query.where(InventoryPart.category == category.upper())

    parts = db.scalars(query).all()
    return [inventory_part_to_dict(part) for part in parts]


def get_purchase_requests(db: Session) -> list[dict]:
    requests = db.scalars(
        select(PurchaseRequest).order_by(
            PurchaseRequest.requested_at.desc()
        )
    ).all()

    result = []

    for purchase in requests:
        job = db.get(Job, purchase.job_id)
        if job:
            result.append(purchase_request_to_dict(purchase, job, db))

    return result


def get_job_detail(db: Session, job_id: str) -> dict | None:
    job = db.get(Job, job_id)

    if not job:
        return None

    visits = db.scalars(
        select(VisitReport)
        .where(VisitReport.job_id == job_id)
        .order_by(VisitReport.recorded_at.desc())
    ).all()

    requests = db.scalars(
        select(PurchaseRequest)
        .where(PurchaseRequest.job_id == job_id)
        .order_by(PurchaseRequest.requested_at.desc())
    ).all()

    latest_check = db.scalar(
        select(InventoryCheck)
        .where(InventoryCheck.job_id == job_id)
        .order_by(InventoryCheck.checked_at_iso.desc())
        .limit(1)
    )

    audit_entries = db.scalars(
        select(AuditLog)
        .where(AuditLog.job_id == job_id)
        .order_by(AuditLog.timestamp.desc())
    ).all()

    revisit = db.scalar(
        select(RevisitSchedule).where(RevisitSchedule.job_id == job_id)
    )

    return {
        "job": job_to_dict(job, db),
        "visitReports": [
            visit_report_to_dict(report) for report in visits
        ],
        "latestInventoryCheck": (
            latest_check.details if latest_check else None
        ),
        "purchaseRequests": [
            purchase_request_to_dict(request, job, db)
            for request in requests
        ],
        "revisit": revisit_to_dict(revisit) if revisit else None,
        "slaAlerts": [],
        "auditTrail": [
            {
                "id": entry.id,
                "jobId": entry.job_id,
                "timestampIso": entry.timestamp.isoformat(),
                "actorName": entry.actor_name,
                "actorRole": entry.actor_role,
                "channel": entry.channel,
                "action": entry.action,
                "outcome": entry.outcome,
                "summary": entry.summary,
            }
            for entry in audit_entries
        ],
    }


def get_dashboard_summary(db: Session) -> dict:
    active_jobs_count = db.scalar(
        select(func.count(Job.id)).where(Job.status != "COMPLETED")
    )
    incomplete_jobs_count = db.scalar(
        select(func.count(Job.id)).where(
            Job.status.in_(
                ("INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL")
            )
        )
    )
    pending_approvals_count = db.scalar(
        select(func.count(PurchaseRequest.id)).where(
            PurchaseRequest.status == "PENDING_APPROVAL"
        )
    )
    pending_approval_value = db.scalar(
        select(
            func.coalesce(func.sum(PurchaseRequest.total_amount_inr), 0.0)
        ).where(PurchaseRequest.status == "PENDING_APPROVAL")
    )
    revisits_scheduled_count = db.scalar(
        select(func.count(RevisitSchedule.id)).where(
            RevisitSchedule.status == "CONFIRMED"
        )
    )

    return {
        "activeJobsCount": active_jobs_count,
        "incompleteJobsCount": incomplete_jobs_count,
        "pendingApprovalsCount": pending_approvals_count,
        "openSlaAlertsCount": 0,
        "revisitsScheduledCount": revisits_scheduled_count,
        "pendingApprovalValueInr": pending_approval_value,
    }
