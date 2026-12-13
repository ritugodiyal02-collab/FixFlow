"""Persist and restore voice-conversation context across WebSocket sessions.

The context stored here is application-level state, not a Gemini Live session
handle. Gemini Live sessions are not assumed to be resumable: on reconnect a
new Live session is briefed with a summary of the persisted context.

Pending confirmations are saved so a technician can still review them, but on
restore they are always marked as stale and cleared from the active context.
They are never re-executed automatically.
"""

from datetime import date, datetime, time, timezone
from enum import Enum

from pydantic import BaseModel
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.models import ConversationContext
from app.visit_service import new_id


UNSET = object()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def to_json_compatible(value: object) -> object:
    """Recursively convert values so SQLAlchemy JSON columns can store them.

    Voice tool results legitimately contain Pydantic models (for example a
    ``CreateVisitReportRequest`` inside a pending confirmation). Storing those
    objects directly raises "is not JSON serializable" during flush.
    """
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, dict):
        return {str(key): to_json_compatible(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [to_json_compatible(item) for item in value]
    # Unknown objects still need to be storable; keep a readable representation.
    return str(value)


def get_or_create_context(
    db: Session,
    conversation_id: str,
    job_id: str,
    technician_id: str,
) -> ConversationContext:
    context = db.scalar(
        select(ConversationContext).where(
            ConversationContext.conversation_id == conversation_id
        )
    )
    if context is None:
        context = ConversationContext(
            id=new_id("CONV"),
            conversation_id=conversation_id,
            job_id=job_id,
            technician_id=technician_id,
            summary="",
            messages=[],
            workflow_state={},
            tool_results=[],
            pending_confirmation=None,
        )
        db.add(context)
        db.flush()
    return context


def save_context(
    db: Session,
    conversation_id: str,
    job_id: str,
    technician_id: str,
    *,
    summary: object = UNSET,
    messages: object = UNSET,
    workflow_state: object = UNSET,
    tool_results: object = UNSET,
    pending_confirmation: object = UNSET,
) -> ConversationContext:
    """Upsert context fields. Pass ``None`` to explicitly clear a field."""
    context = get_or_create_context(db, conversation_id, job_id, technician_id)
    if summary is not UNSET:
        context.summary = str(summary or "")
    if messages is not UNSET:
        context.messages = list(to_json_compatible(messages or []) or [])
    if workflow_state is not UNSET:
        context.workflow_state = dict(to_json_compatible(workflow_state or {}) or {})
    if tool_results is not UNSET:
        context.tool_results = list(to_json_compatible(tool_results or []) or [])
    if pending_confirmation is not UNSET:
        converted = to_json_compatible(pending_confirmation)
        context.pending_confirmation = dict(converted) if converted is not None else None
    context.last_interaction_at = _now()
    db.flush()
    return context


def append_message(
    db: Session,
    conversation_id: str,
    job_id: str,
    technician_id: str,
    speaker: str,
    text: str,
) -> ConversationContext:
    context = get_or_create_context(db, conversation_id, job_id, technician_id)
    messages = list(context.messages or [])
    messages.append(
        {
            "speaker": speaker,
            "text": text[:1000],
            "at": _now().isoformat(),
        }
    )
    return save_context(
        db,
        conversation_id,
        job_id,
        technician_id,
        messages=messages[-50:],
    )


def append_tool_result(
    db: Session,
    conversation_id: str,
    job_id: str,
    technician_id: str,
    name: str,
    result: dict,
) -> ConversationContext:
    context = get_or_create_context(db, conversation_id, job_id, technician_id)
    tool_results = list(context.tool_results or [])
    tool_results.append(
        {
            "name": name,
            "result": result,
            "at": _now().isoformat(),
        }
    )
    return save_context(
        db,
        conversation_id,
        job_id,
        technician_id,
        tool_results=tool_results[-20:],
    )


def restore_context(
    db: Session,
    conversation_id: str,
    job_id: str,
    technician_id: str,
    max_age_minutes: int = 15,
) -> tuple[ConversationContext | None, dict | None]:
    """Load a context by conversation ID, falling back to the latest for job/tech.

    If falling back, only restores if the interaction was within max_age_minutes.
    Any stored pending confirmation is returned for review only and removed
    from the active context so it cannot be replayed by the new session.
    """
    context = db.scalar(
        select(ConversationContext).where(
            ConversationContext.conversation_id == conversation_id
        )
    )
    if context is None:
        context = db.scalar(
            select(ConversationContext)
            .where(
                and_(
                    ConversationContext.job_id == job_id,
                    ConversationContext.technician_id == technician_id,
                )
            )
            .order_by(ConversationContext.last_interaction_at.desc())
        )
        # If the context is too old, don't restore it as "active" context
        if context is not None:
            age = _now() - context.last_interaction_at.replace(tzinfo=timezone.utc)
            if age.total_seconds() > (max_age_minutes * 60):
                return None, None

    if context is None:
        return None, None

    stale_pending = context.pending_confirmation
    if stale_pending:
        stale_pending = {
            **stale_pending,
            "needs_review": True,
            "stale": True,
        }
        context.pending_confirmation = None
        context.last_interaction_at = _now()
        db.flush()
    return context, stale_pending


def build_restore_summary(
    context: ConversationContext | None,
    stale_pending: dict | None,
    job_detail: dict | None,
) -> str:
    """Build a compact briefing for a newly connected Gemini Live session."""
    if context is None and job_detail is None:
        return ""

    parts: list[str] = []
    if job_detail:
        job = job_detail.get("job") or {}
        parts.append(
            "Persisted job: "
            f"{job.get('id', '')} status {job.get('status', '')} "
            f"priority {job.get('priority', '')}."
        )
        visits = job_detail.get("visitReports") or []
        if visits:
            history = "; ".join(
                f"{visit.get('id')}:{visit.get('outcome')}" for visit in visits[:3]
            )
            parts.append(f"Previous visits ({len(visits)} total, newest first): {history}.")
        requests = job_detail.get("purchaseRequests") or []
        if requests:
            states = ", ".join(
                f"{item.get('id')}:{item.get('status')}" for item in requests[:3]
            )
            parts.append(f"Purchase requests: {states}.")
        revisit = job_detail.get("revisit")
        if revisit:
            parts.append(
                f"Revisit {revisit.get('id')} {revisit.get('status')} "
                f"for {revisit.get('proposedWindow', '')}."
            )

    if context is not None:
        workflow = context.workflow_state or {}
        if workflow:
            parts.append(f"Workflow state: {workflow}.")
        if context.summary:
            parts.append(f"Earlier conversation summary: {context.summary}")
        
        messages = context.messages or []
        if messages:
            recent_turns = []
            for msg in messages[-5:]:
                speaker = "Technician" if msg.get("speaker") == "input" else "Assistant"
                recent_turns.append(f"{speaker}: {msg.get('text')}")
            parts.append("Recent dialogue turns: " + " | ".join(recent_turns) + ".")

        results = (context.tool_results or [])[-3:]
        if results:
            parts.append(
                "Recent tool results: "
                + "; ".join(f"{item.get('name')}" for item in results)
                + "."
            )

    if stale_pending:
        kind = stale_pending.get("kind", "action")
        parts.append(
            f"A previous {kind} confirmation ({stale_pending.get('confirmation_id', '')}) "
            "was pending when the session ended. It requires fresh technician review "
            "and explicit confirmation. Do not treat it as approved or execute it."
        )
    else:
        parts.append("No stale pending confirmation requires review.")

    return " ".join(parts)
