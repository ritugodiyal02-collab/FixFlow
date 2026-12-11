
from pydantic import BaseModel, ConfigDict, StrictFloat, StrictInt
from pydantic.alias_generators import to_camel


class CreateVisitReportRequest(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )

    technician_id: str
    technician_name: str
    visit_date_time_iso: str
    work_performed: str
    observations: str
    diagnosis: str
    outcome: str

    incomplete_reason: str | None = None
    required_part_sku: str | None = None
    required_part_name: str | None = None
    required_quantity: StrictInt | StrictFloat | None = None
    additional_notes: str | None = None


class ManagerDecisionRequest(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )

    manager_id: str
    manager_name: str
    decision: str
    note: str | None = None


class ScheduleRevisitRequest(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )

    slot_id: str
    technician_id: str
    technician_name: str
    notes: str | None = None
