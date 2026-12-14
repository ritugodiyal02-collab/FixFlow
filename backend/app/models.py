
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utc_now():
    return datetime.now(timezone.utc)


class Job(Base):
    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    title: Mapped[str] = mapped_column(String, nullable=False)
    reported_issue: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String, nullable=False)
    priority: Mapped[str] = mapped_column(String, nullable=False)

    appliance: Mapped[dict] = mapped_column(JSON, nullable=False)
    customer: Mapped[dict] = mapped_column(JSON, nullable=False)
    assigned_technician: Mapped[dict] = mapped_column(JSON, nullable=False)

    scheduled_slot: Mapped[str] = mapped_column(String, nullable=False)
    sla_deadline_iso: Mapped[str] = mapped_column(String, nullable=False)
    updated_at_iso: Mapped[str] = mapped_column(String, nullable=False)

    purchase_requests: Mapped[list["PurchaseRequest"]] = relationship(
        "PurchaseRequest", back_populates="job", cascade="all, delete-orphan"
    )
    revisit: Mapped["RevisitSchedule"] = relationship(
        "RevisitSchedule", back_populates="job", uselist=False, cascade="all, delete-orphan"
    )
    visit_reports: Mapped[list["VisitReport"]] = relationship(
        "VisitReport", back_populates="job", cascade="all, delete-orphan"
    )


class InventoryPart(Base):
    __tablename__ = "inventory_parts"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    sku: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    category: Mapped[str] = mapped_column(String, nullable=False)

    compatible_brands: Mapped[list] = mapped_column(JSON, nullable=False)
    compatible_models: Mapped[list] = mapped_column(JSON, nullable=False)

    available_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    min_stock_threshold: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_price_inr: Mapped[float] = mapped_column(Float, nullable=False)
    warehouse_location: Mapped[str] = mapped_column(String, nullable=False)

    supplier: Mapped[dict] = mapped_column(JSON, nullable=False)


class VisitReport(Base):
    __tablename__ = "visit_reports"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), nullable=False)
    technician_id: Mapped[str] = mapped_column(String, nullable=False)
    technician_name: Mapped[str] = mapped_column(String, nullable=False)

    job: Mapped["Job"] = relationship("Job", back_populates="visit_reports")

    visit_date_time_iso: Mapped[str] = mapped_column(String, nullable=False)
    outcome: Mapped[str] = mapped_column(String, nullable=False)
    work_performed: Mapped[str] = mapped_column(Text, nullable=False)
    observations: Mapped[str] = mapped_column(Text, nullable=False)
    diagnosis: Mapped[str] = mapped_column(Text, nullable=False)

    customer_complaint: Mapped[str | None] = mapped_column(Text)
    visit_start_iso: Mapped[str | None] = mapped_column(String)
    visit_end_iso: Mapped[str | None] = mapped_column(String)
    parts_used: Mapped[list] = mapped_column(
        JSON, default=list, nullable=False
    )
    pending_actions: Mapped[list] = mapped_column(
        JSON, default=list, nullable=False
    )
    submitted_at_iso: Mapped[str | None] = mapped_column(String)
    confirmation_key: Mapped[str | None] = mapped_column(
        String, index=True
    )

    incomplete_reason: Mapped[str | None] = mapped_column(Text)
    required_part_sku: Mapped[str | None] = mapped_column(String)
    required_part_name: Mapped[str | None] = mapped_column(String)
    required_quantity: Mapped[int | None] = mapped_column(Integer)
    additional_notes: Mapped[str | None] = mapped_column(Text)

    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=utc_now,
        nullable=False,
    )


class PurchaseRequest(Base):
    __tablename__ = "purchase_requests"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), nullable=False)
    visit_report_id: Mapped[str] = mapped_column(
        ForeignKey("visit_reports.id"), nullable=False
    )

    job: Mapped["Job"] = relationship("Job", back_populates="purchase_requests")
    visit_report: Mapped["VisitReport"] = relationship("VisitReport")
    inventory_part: Mapped["InventoryPart"] = relationship(
        "InventoryPart",
        primaryjoin="foreign(PurchaseRequest.part_id) == remote(InventoryPart.id)",
        viewonly=True,
    )

    part_id: Mapped[str] = mapped_column(String, nullable=False)
    part_sku: Mapped[str] = mapped_column(String, nullable=False)
    part_name: Mapped[str] = mapped_column(String, nullable=False)

    required_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    available_quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    shortage_quantity: Mapped[int] = mapped_column(Integer, nullable=False)

    unit_price_inr: Mapped[float] = mapped_column(Float, nullable=False)
    total_amount_inr: Mapped[float] = mapped_column(Float, nullable=False)

    status: Mapped[str] = mapped_column(
        String, default="PENDING_APPROVAL", nullable=False
    )
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )

    decided_by_manager_id: Mapped[str | None] = mapped_column(String)
    decided_by_manager_name: Mapped[str | None] = mapped_column(String)
    decided_at_iso: Mapped[str | None] = mapped_column(String)
    decision_note: Mapped[str | None] = mapped_column(Text)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), nullable=False)

    actor_name: Mapped[str] = mapped_column(String, nullable=False)
    actor_role: Mapped[str] = mapped_column(String, nullable=False)
    channel: Mapped[str] = mapped_column(String, nullable=False)

    action: Mapped[str] = mapped_column(String, nullable=False)
    outcome: Mapped[str] = mapped_column(String, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)

    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )


class InventoryCheck(Base):
    __tablename__ = "inventory_checks"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), nullable=False)
    visit_report_id: Mapped[str] = mapped_column(
        ForeignKey("visit_reports.id"), nullable=False
    )
    details: Mapped[dict] = mapped_column(JSON, nullable=False)
    checked_at_iso: Mapped[str] = mapped_column(String, nullable=False)


class RevisitSchedule(Base):
    __tablename__ = "revisits"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    job_id: Mapped[str] = mapped_column(
        ForeignKey("jobs.id"), unique=True, nullable=False
    )

    job: Mapped["Job"] = relationship("Job", back_populates="revisit")

    slot_id: Mapped[str | None] = mapped_column(String)
    date_label: Mapped[str] = mapped_column(String, nullable=False)
    time_window: Mapped[str] = mapped_column(String, nullable=False)
    proposed_window: Mapped[str] = mapped_column(String, nullable=False)
    start_iso: Mapped[str] = mapped_column(String, nullable=False)
    end_iso: Mapped[str] = mapped_column(String, nullable=False)

    technician_id: Mapped[str] = mapped_column(String, nullable=False)
    technician_name: Mapped[str] = mapped_column(String, nullable=False)

    status: Mapped[str] = mapped_column(
        String, default="CONFIRMED", nullable=False
    )
    technician_confirmed: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    customer_confirmed: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    linked_purchase_request_id: Mapped[str | None] = mapped_column(String)

    scheduled_at_iso: Mapped[str] = mapped_column(String, nullable=False)
    updated_at_iso: Mapped[str] = mapped_column(String, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)


class ConversationContext(Base):
    """Persisted voice-conversation state for a job and technician.

    This is app-level context (not a Gemini Live session handle). It survives
    WebSocket disconnects so a new session can be briefed with the previous
    workflow state. Pending confirmations are stored for review but are never
    re-executed automatically.
    """

    __tablename__ = "conversation_contexts"

    id: Mapped[str] = mapped_column(String, primary_key=True)
    conversation_id: Mapped[str] = mapped_column(
        String, unique=True, index=True, nullable=False
    )
    job_id: Mapped[str] = mapped_column(ForeignKey("jobs.id"), nullable=False)
    technician_id: Mapped[str] = mapped_column(String, nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    messages: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    workflow_state: Mapped[dict] = mapped_column(
        JSON, default=dict, nullable=False
    )
    tool_results: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    pending_confirmation: Mapped[dict | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
    last_interaction_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, nullable=False
    )
