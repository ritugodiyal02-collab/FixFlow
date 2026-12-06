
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
