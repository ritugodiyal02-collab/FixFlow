
from datetime import datetime
import math

from app.schemas import CreateVisitReportRequest


MIN_PART_QUANTITY = 1
MAX_PART_QUANTITY = 20
MIN_TEXT_LENGTH = 5

VALID_OUTCOMES = {
    "COMPLETED",
    "INCOMPLETE",
    "FURTHER_DIAGNOSIS_REQUIRED",
}


def _valid_quantity(value: int | float | None) -> bool:
    if value is None or isinstance(value, bool):
        return False

    return (
        math.isfinite(value)
        and value.is_integer()
        and MIN_PART_QUANTITY <= value <= MAX_PART_QUANTITY
        if isinstance(value, float)
        else MIN_PART_QUANTITY <= value <= MAX_PART_QUANTITY
    )


def _parse_iso(value: str | None) -> datetime | None:
    if not value or not value.strip():
        return None
    return datetime.fromisoformat(value.strip().replace("Z", "+00:00"))


def validate_visit_report_input(
    report: CreateVisitReportRequest,
) -> dict[str, str]:
    errors: dict[str, str] = {}

    try:
        datetime.fromisoformat(
            report.visit_date_time_iso.replace("Z", "+00:00")
        )
    except (ValueError, TypeError):
        errors["visitDateTimeIso"] = "Enter a valid visit date and time."

    # Technicians may edit the visit window. Both endpoints are optional, but
    # if supplied they must be valid and ordered. The system submission
    # timestamp is never accepted from the client.
    start = None
    end = None
    try:
        start = _parse_iso(report.visit_start_iso)
    except (ValueError, TypeError):
        errors["visitStartIso"] = "Enter a valid visit start time."
    try:
        end = _parse_iso(report.visit_end_iso)
    except (ValueError, TypeError):
        errors["visitEndIso"] = "Enter a valid visit end time."
    if start and end and start > end:
        errors["visitEndIso"] = "Visit end time must be after the start time."

    for field in ("parts_used", "pending_actions"):
        values = getattr(report, field)
        if values is not None:
            if not isinstance(values, list) or len(values) > 20:
                errors[field] = "Provide a list of at most 20 entries."
            elif any(not isinstance(item, str) or not item.strip() for item in values):
                errors[field] = "Each entry must be a non-empty string."

    if len(report.work_performed.strip()) < MIN_TEXT_LENGTH:
        errors["workPerformed"] = (
            "Describe the work performed (at least 5 characters)."
        )

    if len(report.observations.strip()) < MIN_TEXT_LENGTH:
        if report.outcome == "INCOMPLETE":
            errors["observations"] = (
                "Provide technician observations explaining the "
                "incomplete repair (at least 5 characters)."
            )
        else:
            errors["observations"] = (
                "Record technician observations (at least 5 characters)."
            )

    if len(report.diagnosis.strip()) < MIN_TEXT_LENGTH:
        errors["diagnosis"] = (
            "Enter the diagnosis or suspected issue (at least 5 characters)."
        )

    if report.outcome not in VALID_OUTCOMES:
        errors["outcome"] = "Select a valid repair outcome."

    part_name = (report.required_part_name or "").strip()
    has_part = bool(part_name)
    quantity = report.required_quantity

    if report.outcome == "INCOMPLETE":
        if not report.incomplete_reason or len(report.incomplete_reason.strip()) < MIN_TEXT_LENGTH:
            errors["incompleteReason"] = (
                "Specify the reason the repair could not be completed."
            )

        if not has_part:
            errors["requiredPartName"] = (
                "Select or enter the required spare part."
            )

        if not _valid_quantity(quantity):
            errors["requiredQuantity"] = (
                "Enter a whole-number quantity between 1 and 20."
            )

    elif has_part or quantity is not None:
        if not has_part:
            errors["requiredPartName"] = (
                "Specify the spare part name when entering a quantity."
            )

        if not _valid_quantity(quantity):
            errors["requiredQuantity"] = (
                "Enter a whole-number quantity between 1 and 20."
            )

    return errors
