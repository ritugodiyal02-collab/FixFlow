import asyncio
import base64
import contextvars
import json
import logging
import os
import re
import secrets
import threading
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from google import genai
from google.auth.credentials import Credentials
from google.genai.errors import APIError
from google.genai import types
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnected
from websockets.asyncio.client import ClientConnection

from app.database import get_db
from app.models import InventoryPart, Job
from app.read_service import get_inventory_parts, get_job_detail
from app.schemas import CreateVisitReportRequest
from app.validation import validate_visit_report_input
from app.visit_service import (
    check_stock_for_job,
    completion_blockers,
    create_purchase_request_for_job,
    part_is_compatible,
    submit_visit_report,
    update_job_status_for_technician,
)


router = APIRouter()

LIVE_MODEL = os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live")
GOOGLE_CLOUD_PROJECT = os.getenv(
    "GOOGLE_CLOUD_PROJECT", "erudite-dolphin-txjsq"
)
GOOGLE_CLOUD_LOCATION = os.getenv("GOOGLE_CLOUD_LOCATION", "us-central1")
DEMO_TECHNICIAN = {"id": "tech-01", "name": "Rohan Verma"}
_voice_connection_timing: contextvars.ContextVar[dict[str, Any] | None] = (
    contextvars.ContextVar("voice_connection_timing", default=None)
)


@dataclass(slots=True)
class VoiceRuntime:
    client: genai.Client
    credentials: Credentials
    credential_lock: asyncio.Lock
    worker_id: str
    client_initialization_ms: float
    credential_discovery_ms: float
    startup_token_refresh_ms: float


class SerializedCredentials(Credentials):
    """Serialize token refresh across the app and the GenAI SDK.

    Both FixFlow and ``google-genai`` can refresh the same credentials object
    (the app before opening a session, the SDK during ``live.connect``). The SDK
    uses its own asyncio lock, so a plain app lock cannot coordinate with it.
    Wrapping the shared object with one thread lock makes every refresh call,
    regardless of caller, run one at a time.
    """

    def __init__(self, credentials: Credentials) -> None:
        self._credentials = credentials
        self._refresh_lock = threading.Lock()

    @property
    def token(self):
        return self._credentials.token

    @property
    def expiry(self):
        return self._credentials.expiry

    @property
    def expired(self):
        return self._credentials.expired

    def refresh(self, request) -> None:
        with self._refresh_lock:
            self._credentials.refresh(request)

    def apply(self, headers, token=None) -> None:
        self._credentials.apply(headers, token=token)

    def before_request(self, request, method, url, headers) -> None:
        self._credentials.before_request(request, method, url, headers)

    def __getattr__(self, name):
        return getattr(self._credentials, name)


class InstrumentedVertexWebSocketConnection(ClientConnection):
    def connection_made(self, transport) -> None:
        super().connection_made(transport)
        timing = _voice_connection_timing.get()
        if timing is not None:
            connected_at = time.perf_counter()
            _log_voice_startup(
                "websocket_transport_connected",
                timing["session_id"],
                timing["job_id"],
                timing["started_at"],
                phase_ms=round(
                    (connected_at - timing["connection_initiated_at"]) * 1000,
                    2,
                ),
            )

    async def handshake(self, additional_headers=None, user_agent_header="") -> None:
        timing = _voice_connection_timing.get()
        if timing is None:
            await super().handshake(additional_headers, user_agent_header)
            return

        started_at = time.perf_counter()
        succeeded = False
        _log_voice_startup(
            "websocket_upgrade_initiated",
            timing["session_id"],
            timing["job_id"],
            timing["started_at"],
        )
        try:
            await super().handshake(additional_headers, user_agent_header)
            succeeded = True
        finally:
            _log_voice_startup(
                "websocket_upgrade_completed",
                timing["session_id"],
                timing["job_id"],
                timing["started_at"],
                phase_ms=round((time.perf_counter() - started_at) * 1000, 2),
                succeeded=succeeded,
            )

    async def send(self, message, *args, **kwargs):
        timing = _voice_connection_timing.get()
        if timing is None or timing.get("setup_request_finished_at") is not None:
            return await super().send(message, *args, **kwargs)

        started_at = time.perf_counter()
        succeeded = False
        _log_voice_startup(
            "gemini_setup_request_initiated",
            timing["session_id"],
            timing["job_id"],
            timing["started_at"],
        )
        try:
            result = await super().send(message, *args, **kwargs)
            succeeded = True
            return result
        finally:
            finished_at = time.perf_counter()
            timing["setup_request_finished_at"] = finished_at
            _log_voice_startup(
                "gemini_setup_request_sent",
                timing["session_id"],
                timing["job_id"],
                timing["started_at"],
                phase_ms=round((finished_at - started_at) * 1000, 2),
                succeeded=succeeded,
            )

    async def recv(self, decode=None):
        timing = _voice_connection_timing.get()
        if (
            timing is None
            or timing.get("setup_request_finished_at") is None
            or timing.get("setup_complete_received_at") is not None
        ):
            return await super().recv(decode)

        started_at = time.perf_counter()
        succeeded = False
        _log_voice_startup(
            "waiting_for_setup_complete",
            timing["session_id"],
            timing["job_id"],
            timing["started_at"],
        )
        try:
            response = await super().recv(decode)
            succeeded = True
            return response
        finally:
            finished_at = time.perf_counter()
            timing["setup_complete_received_at"] = finished_at
            _log_voice_startup(
                "setup_complete_received",
                timing["session_id"],
                timing["job_id"],
                timing["started_at"],
                phase_ms=round((finished_at - started_at) * 1000, 2),
                succeeded=succeeded,
            )


def assistant_requests_job_id(text: str) -> bool:
    normalized = " ".join(text.lower().split())
    mentions_identifier = re.search(r"\bjob\s*(?:id|number|identifier)\b", normalized)
    asks_for_value = re.search(
        r"\b(?:what|which|tell|provide|share|give|send|enter|confirm|need)\b",
        normalized,
    )
    return bool(mentions_identifier and asks_for_value)


def create_live_client(credentials: Credentials | None = None) -> genai.Client:
    client_options: dict[str, Any] = {
        "vertexai": True,
        "project": GOOGLE_CLOUD_PROJECT,
        "location": GOOGLE_CLOUD_LOCATION,
        "http_options": types.HttpOptions(
            async_client_args={
                "create_connection": InstrumentedVertexWebSocketConnection,
            }
        ),
    }
    if credentials is not None:
        client_options["credentials"] = credentials
    return genai.Client(
        **client_options,
    )


def get_voice_runtime(websocket: WebSocket) -> VoiceRuntime | None:
    runtime = getattr(websocket.app.state, "voice_runtime", None)
    if not isinstance(runtime, VoiceRuntime):
        return None
    return runtime


async def ensure_voice_credentials_fresh(
    runtime: VoiceRuntime,
    session_id: str,
    job_id: str,
    started_at: float,
) -> None:
    async with runtime.credential_lock:
        if runtime.credentials.token and not runtime.credentials.expired:
            _log_voice_startup(
                "adc_token_refresh_skipped",
                session_id,
                job_id,
                started_at,
                reason="credential_valid",
            )
            return

        refresh_started = time.perf_counter()
        _log_voice_startup("adc_token_refresh_initiated", session_id, job_id, started_at)
        try:
            from google.auth.transport.requests import Request

            await asyncio.to_thread(runtime.credentials.refresh, Request())
        except Exception as error:
            _log_voice_exception(
                "adc_token_refresh_failed",
                error,
                session_id,
                job_id,
                started_at,
            )
            raise
        _log_voice_startup(
            "adc_token_refresh_completed",
            session_id,
            job_id,
            started_at,
            phase_ms=round((time.perf_counter() - refresh_started) * 1000, 2),
        )


def compatible_inventory_parts(db: Session, job: Job) -> list[InventoryPart]:
    """Return depot parts compatible with the job's appliance.

    The voice model receives this catalogue so a generic phrase such as
    "compressor" maps to the real SKU without asking the technician for a part
    number they cannot see.
    """
    return [
        part
        for part in db.scalars(select(InventoryPart)).all()
        if part_is_compatible(part, job)
    ]


def live_config(
    job_id: str,
    job: dict[str, Any],
    compatible_parts: list[InventoryPart] | None = None,
) -> types.LiveConnectConfig:
    parts_catalog = [
        {
            "sku": part.sku,
            "name": part.name,
            "availableQuantity": part.available_quantity,
        }
        for part in (compatible_parts or [])
    ]
    parts_catalog_json = json.dumps(parts_catalog, ensure_ascii=True)
    record_visit_schema = {
        "type": "OBJECT",
        "properties": {
            "visit_date_time_iso": {"type": "STRING"},
            "work_performed": {"type": "STRING"},
            "observations": {"type": "STRING"},
            "diagnosis": {"type": "STRING"},
            "outcome": {
                "type": "STRING",
                "enum": ["COMPLETED", "INCOMPLETE", "FURTHER_DIAGNOSIS_REQUIRED"],
            },
            "incomplete_reason": {"type": "STRING"},
            "required_part_sku": {
                "type": "STRING",
                "description": "SKU from the compatible inventory parts list.",
            },
            "required_part_name": {"type": "STRING"},
            "required_quantity": {"type": "NUMBER"},
            "additional_notes": {"type": "STRING"},
        },
        "required": [
            "visit_date_time_iso",
            "work_performed",
            "observations",
            "diagnosis",
            "outcome",
        ],
    }
    tools = types.Tool(
        function_declarations=[
            types.FunctionDeclaration(
                name="get_job",
                description="Retrieve the current persisted job. The current job ID is supplied by the active voice session; do not ask the technician for it.",
                parameters={
                    "type": "OBJECT",
                    "properties": {},
                },
            ),
            types.FunctionDeclaration(
                name="update_job_status",
                description="Move the current job through an allowed status transition. A COMPLETED status requires technician confirmation and a verified completed visit with no blockers.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "status": {"type": "STRING", "enum": ["IN_PROGRESS", "INCOMPLETE_PART_REQUIRED", "AWAITING_APPROVAL", "COMPLETED"]},
                        "reason": {"type": "STRING"},
                    },
                    "required": ["status", "reason"],
                },
            ),
            types.FunctionDeclaration(
                name="record_visit",
                description=(
                    "Prepare a visit report from the conversation. The technician "
                    "must review and explicitly confirm it before it is saved."
                ),
                parameters=record_visit_schema,
            ),
            types.FunctionDeclaration(
                name="check_stock",
                description=(
                    "Check compatible inventory availability for a part and quantity "
                    "on the current job. Use a SKU from the compatible parts list; if "
                    "the technician only names a part such as 'compressor', pass "
                    "part_name and omit part_sku. Never ask for a SKU or part number "
                    "when a compatible part is listed. This is a read/check action and "
                    "creates an audit record."
                ),
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "part_sku": {"type": "STRING"},
                        "part_name": {"type": "STRING"},
                        "quantity": {"type": "INTEGER"},
                    },
                    "required": ["quantity"],
                },
            ),
            types.FunctionDeclaration(
                name="create_purchase_request",
                description=(
                    "Create a pending manager-approval request for the shortage of a "
                    "compatible part on the current job. Use a SKU from the compatible "
                    "parts list, or pass part_name when the technician only names the "
                    "part. Never ask for a SKU when a compatible part is listed. "
                    "Technicians cannot approve or reject requests."
                ),
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "part_sku": {"type": "STRING"},
                        "part_name": {"type": "STRING"},
                        "quantity": {"type": "INTEGER"},
                    },
                    "required": ["quantity"],
                },
            ),
            types.FunctionDeclaration(
                name="get_workflow_status",
                description="Get the current job, visit, inventory, purchase-request, and audit workflow state.",
                parameters={
                    "type": "OBJECT",
                    "properties": {},
                },
            ),
            types.FunctionDeclaration(
                name="search_inventory",
                description="Search the inventory catalog for spare parts. Match results against appliance compatibility.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "query": {"type": "STRING", "description": "Search term for part name or type (e.g., 'compressor')."},
                        "category": {"type": "STRING", "enum": ["AC", "REFRIGERATOR"]},
                    },
                    "required": ["query"],
                },
            ),
        ]
    )
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        system_instruction=(
            "You are FixFlow's field-service voice assistant. Understand and respond "
            "naturally in Hindi or English, following the technician's language. "
            f"You were launched from the Job Details page for active job {job_id}. "
            f"Authoritative persisted job context: {json.dumps({key: job.get(key) for key in ('id', 'title', 'status', 'reportedIssue', 'appliance')}, ensure_ascii=True)}. "
            f"Compatible inventory parts for this appliance (authoritative): {parts_catalog_json}. "
            "Technicians describe component failures naturally (e.g. 'compressor is faulty'). "
            "Identify required parts from the description and job context. Use search_inventory "
            "to find matching parts in the catalog if you need more details. "
            "Map the technician's description to a compatible listed part and use its SKU automatically. "
            "If exactly one compatible match exists, call check_stock automatically. "
            "If multiple matches exist, ask a relevant clarification question. "
            "Never ask the technician for a SKU, part number, or manual when a compatible part is listed. "
            "Use these exact tool parameter names: part_sku, part_name, quantity. "
            "This job ID is already known. Never ask the technician to provide or repeat it. "
            "For requests about this job, call the appropriate tool using this exact ID automatically. "
            "Use get_job for additional persisted job facts. Ask questions only for missing report details, never for the job ID. "
            "Use get_workflow_status "
            "for progress, stock, and approval state. Call record_visit only when asked to prepare "
            "a report. Never say a mutation succeeded until the backend tool result confirms it. "
            "A report or status COMPLETED action requires explicit screen confirmation. Never claim "
            "a part request is approved; it remains pending for a manager. Never approve/reject "
            "purchase requests. Never invent job facts or status changes."
        ),
        tools=[tools],
    )


def _check_assigned_job(db: Session, job_id: str) -> Job:
    job = db.get(Job, job_id)
    if job is None:
        raise ValueError("Job not found.")
    if job.assigned_technician.get("id") != DEMO_TECHNICIAN["id"]:
        raise PermissionError("Technician is not assigned to this job.")
    return job


def resolve_part_sku(db: Session, job: Job, arguments: dict[str, Any]) -> str:
    """Resolve a voice part reference to a real inventory SKU.

    The technician may say "compressor"; the model may pass a SKU, a part
    name, or both. Matching on name here keeps stock checks and purchase
    requests working even when no SKU is spoken.
    """
    raw_sku = str(arguments.get("part_sku") or "").strip()
    raw_name = str(arguments.get("part_name") or "").strip()

    if raw_sku:
        part = db.scalar(
            select(InventoryPart).where(
                or_(InventoryPart.sku == raw_sku, InventoryPart.id == raw_sku)
            )
        )
        if part is not None:
            return part.sku

    if raw_name:
        candidates = list(
            db.scalars(
                select(InventoryPart).where(
                    InventoryPart.name.ilike(f"%{raw_name}%")
                )
            ).all()
        )
        compatible = [part for part in candidates if part_is_compatible(part, job)]
        if compatible:
            return compatible[0].sku
        if candidates:
            return candidates[0].sku

    return raw_sku or raw_name


def prepare_visit_report(
    db: Session,
    connection_job_id: str,
    arguments: dict[str, Any],
) -> tuple[CreateVisitReportRequest | None, dict[str, str]]:
    requested_job_id = str(arguments.pop("job_id", connection_job_id))
    if requested_job_id != connection_job_id:
        return None, {"jobId": "Report job must match the active voice session."}
    _check_assigned_job(db, connection_job_id)

    payload = dict(arguments)
    payload.pop("technician_id", None)
    payload.pop("technicianId", None)
    payload.pop("technician_name", None)
    payload.pop("technicianName", None)
    payload["technician_id"] = DEMO_TECHNICIAN["id"]
    payload["technician_name"] = DEMO_TECHNICIAN["name"]
    payload.setdefault("visit_date_time_iso", datetime.now(timezone.utc).isoformat())

    # Resolve part SKU if only name was provided by the voice model
    job_instance = db.get(Job, connection_job_id)
    if job_instance and (payload.get("required_part_name") or payload.get("required_part_sku")):
        resolved_sku = resolve_part_sku(db, job_instance, payload)
        if resolved_sku:
            payload["required_part_sku"] = resolved_sku

    try:
        report = CreateVisitReportRequest.model_validate(payload)
    except Exception as error:
        return None, {"report": str(error)}

    errors = validate_visit_report_input(report)
    if report.outcome == "COMPLETED":
        blockers = completion_blockers(db, connection_job_id)
        if any("awaiting manager approval" in blocker for blocker in blockers):
            return None, {"outcome": "; ".join(blockers)}
    return (report, {}) if not errors else (None, errors)


def _tool_error(error: Exception) -> dict[str, str]:
    if isinstance(error, HTTPException):
        detail = error.detail
        return {"error": detail if isinstance(detail, str) else json.dumps(detail)}
    if isinstance(error, PermissionError):
        return {"error": str(error)}
    if isinstance(error, ValueError):
        return {"error": str(error)}
    return {"error": "Unable to process this tool request."}


def confirm_pending_visit(
    db: Session,
    job_id: str,
    pending: dict[str, Any],
    confirmation_id: str,
    approved: bool,
) -> dict[str, Any] | None:
    if confirmation_id != pending["confirmation_id"]:
        raise ValueError("Confirmation does not match the pending report.")
    if not approved:
        return None
    _check_assigned_job(db, job_id)
    blockers = completion_blockers(db, job_id)
    if pending["report"].outcome == "COMPLETED" and any(
        "awaiting manager approval" in blocker for blocker in blockers
    ):
        raise ValueError("A purchase request is still awaiting manager approval.")
    return submit_visit_report(
        db, job_id, pending["report"], channel="VOICE_AGENT"
    )


async def _handle_function_call(
    websocket: WebSocket,
    session: Any,
    db: Session,
    connection_job_id: str,
    call: Any,
    pending: dict[str, Any] | None,
) -> dict[str, Any] | None:
    name = call.name
    arguments = dict(call.args or {})
    if pending is not None and name in {
        "record_visit",
        "update_job_status",
        "create_purchase_request",
    }:
        return {"error": "Finish or cancel the pending confirmation before another change."}
    requested_job_id = str(arguments.get("job_id") or connection_job_id)
    if requested_job_id != connection_job_id:
        return {"error": "Requested job does not match the active voice session."}

    if name == "get_job":
        try:
            _check_assigned_job(db, requested_job_id)
            detail = get_job_detail(db, requested_job_id)
            return {"job": detail["job"] if detail else None}
        except Exception as error:
            return _tool_error(error)

    if name == "get_workflow_status":
        try:
            _check_assigned_job(db, connection_job_id)
            detail = get_job_detail(db, connection_job_id)
            if detail is None:
                return {"error": "Job not found."}
            return {
                "job": detail["job"],
                "latestVisit": detail["visitReports"][0] if detail["visitReports"] else None,
                "latestInventoryCheck": detail["latestInventoryCheck"],
                "purchaseRequests": detail["purchaseRequests"],
                "completionBlockers": completion_blockers(db, connection_job_id),
                "auditTrail": detail["auditTrail"],
            }
        except Exception as error:
            return _tool_error(error)

    if name == "search_inventory":
        try:
            query = str(arguments.get("query", "")).strip().lower()
            category = str(arguments.get("category") or "").strip().upper()
            if not category:
                job = db.get(Job, connection_job_id)
                category = job.appliance.get("category") if job else None

            parts = get_inventory_parts(db, category)
            if query:
                parts = [
                    p for p in parts
                    if query in p["name"].lower() or query in p["sku"].lower()
                ]
            return {"parts": parts}
        except Exception as error:
            return _tool_error(error)

    if name == "update_job_status":
        target_status = str(arguments.get("status", "")).strip().upper()
        reason = str(arguments.get("reason", ""))
        if target_status == "COMPLETED":
            try:
                job = _check_assigned_job(db, connection_job_id)
                if job.status not in ("IN_PROGRESS", "INCOMPLETE_PART_REQUIRED"):
                    return {"error": f"Job status cannot transition from {job.status} to COMPLETED."}
                blockers = completion_blockers(db, connection_job_id)
                if blockers:
                    return {"error": "Job cannot be marked completed.", "completionBlockers": blockers}
                if len(reason.strip()) < 5:
                    return {"error": "A completion reason of at least 5 characters is required."}
            except Exception as error:
                return _tool_error(error)
            pending_status = {
                "kind": "job_status",
                "confirmation_id": secrets.token_urlsafe(18),
                "call_id": call.id,
                "call_name": call.name,
                "status": target_status,
                "reason": reason,
            }
            await websocket.send_json(
                {
                    "type": "action_confirmation",
                    "confirmationId": pending_status["confirmation_id"],
                    "action": "mark_job_completed",
                    "jobId": connection_job_id,
                    "summary": reason.strip(),
                    "message": "Latest visit verifies completion and no pending purchase requests remain.",
                }
            )
            return pending_status
        try:
            _check_assigned_job(db, connection_job_id)
            result = update_job_status_for_technician(
                db,
                connection_job_id,
                target_status,
                reason,
                DEMO_TECHNICIAN["name"],
            )
            detail = get_job_detail(db, connection_job_id)
            return {"success": True, "job": detail["job"] if detail else result}
        except Exception as error:
            return _tool_error(error)

    if name == "check_stock":
        try:
            job = _check_assigned_job(db, connection_job_id)
            result = check_stock_for_job(
                db,
                connection_job_id,
                resolve_part_sku(db, job, arguments),
                int(arguments.get("quantity", 0)),
                DEMO_TECHNICIAN["name"],
            )
            return {"success": True, "stock": result}
        except Exception as error:
            return _tool_error(error)

    if name == "create_purchase_request":
        try:
            job = _check_assigned_job(db, connection_job_id)
            result = create_purchase_request_for_job(
                db,
                connection_job_id,
                resolve_part_sku(db, job, arguments),
                int(arguments.get("quantity", 0)),
                DEMO_TECHNICIAN["name"],
            )
            detail = get_job_detail(db, connection_job_id)
            return {
                "success": True,
                "purchaseRequest": result["purchaseRequest"],
                "duplicatePrevented": result["duplicatePrevented"],
                "job": detail["job"] if detail else result["job"],
                "approvalRequired": True,
            }
        except Exception as error:
            return _tool_error(error)

    if name != "record_visit":
        return {"error": "Unknown tool."}
    if pending is not None:
        return {"error": "A visit report is already awaiting technician confirmation."}

    try:
        report, errors = prepare_visit_report(db, connection_job_id, arguments)
    except Exception as error:
        return _tool_error(error)
    if report is None:
        return {"error": "Report needs correction.", "fields": errors}

    pending_report = {
        "kind": "visit",
        "confirmation_id": secrets.token_urlsafe(18),
        "call_id": call.id,
        "call_name": call.name,
        "report": report,
    }
    await websocket.send_json(
        {
            "type": "report_preview",
            "confirmationId": pending_report["confirmation_id"],
            "report": report.model_dump(
                by_alias=True,
                exclude={"technician_id", "technician_name"},
            ),
            "technician": DEMO_TECHNICIAN["name"],
        }
    )
    return pending_report


async def _stream_live_responses(
    websocket: WebSocket,
    session: Any,
    db: Session,
    job_id: str,
    pending: list[dict[str, Any] | None],
) -> None:
    output_turn_text = ""
    last_user_text = ""
    suppress_output_turn = False
    correction_count = 0
    while True:
        correct_after_turn = False
        async for response in session.receive():
            content = response.server_content
            if content is not None:
                for kind, transcription in (
                    ("input", content.input_transcription or content.interim_input_transcription),
                    ("output", content.output_transcription),
                ):
                    if transcription and transcription.text:
                        if kind == "input":
                            last_user_text = f"{last_user_text} {transcription.text}".strip()[-500:]
                            await websocket.send_json(
                                {"type": "transcription", "speaker": kind, "text": transcription.text}
                            )
                        else:
                            output_turn_text = f"{output_turn_text} {transcription.text}".strip()[-300:]
                            if assistant_requests_job_id(output_turn_text) and not suppress_output_turn:
                                suppress_output_turn = True
                                await websocket.send_json({"type": "audio_reset"})
                            if not suppress_output_turn:
                                await websocket.send_json(
                                    {"type": "transcription", "speaker": kind, "text": transcription.text}
                                )
                if content.model_turn:
                    if not suppress_output_turn:
                        for part in content.model_turn.parts or []:
                            if part.inline_data and part.inline_data.data:
                                audio_bytes = part.inline_data.data
                                if isinstance(audio_bytes, str):
                                    audio_bytes = audio_bytes.encode("latin1")
                                await websocket.send_json(
                                    {
                                        "type": "audio",
                                        "mimeType": part.inline_data.mime_type or "audio/pcm;rate=24000",
                                        "data": base64.b64encode(audio_bytes).decode("ascii"),
                                    }
                                )

            if response.tool_call:
                for call in response.tool_call.function_calls or []:
                    result = await _handle_function_call(
                        websocket, session, db, job_id, call, pending[0]
                    )
                    if isinstance(result, dict) and result.get("kind") in ("visit", "job_status") and "confirmation_id" in result:
                        pending[0] = result
                    else:
                        await session.send_tool_response(
                            function_responses=[
                                types.FunctionResponse(
                                    id=call.id,
                                    name=call.name,
                                    response=result or {},
                                )
                            ]
                        )
            if content is not None and content.turn_complete:
                correct_after_turn = suppress_output_turn
        if correct_after_turn:
            correction_count += 1
            if correction_count <= 3:
                await session.send_client_content(
                    turns=types.Content(
                        role="user",
                        parts=[
                            types.Part(
                                text=(
                                    f"Correction: this voice session is already bound to job {job_id}. "
                                    "Do not ask for a job ID. Use the current job context and answer this latest technician request: "
                                    f"{last_user_text or 'Continue helping with the active job.'}"
                                )
                            )
                        ],
                    ),
                    turn_complete=True,
                )
            else:
                await websocket.send_json(
                    {
                        "type": "error",
                        "message": "Gemini repeatedly requested a job ID. The current session is already bound to this job; please retry the request.",
                    }
                )
            output_turn_text = ""
            suppress_output_turn = False
        await asyncio.sleep(0)


@router.websocket("/ws/voice/{job_id}")
async def voice_websocket(
    websocket: WebSocket,
    job_id: str,
    demo_role: str = Query(default="", alias="demoRole"),
    db: Session = Depends(get_db),
    session_id: str | None = Query(default=None, alias="sessionId"),
    runtime: VoiceRuntime | None = Depends(get_voice_runtime),
) -> None:
    started_at = time.perf_counter()
    correlation_id = session_id.strip() if session_id and session_id.strip() else secrets.token_urlsafe(12)

    _log_voice_startup("ws_handler_entered", correlation_id, job_id, started_at)
    await websocket.accept()
    _log_voice_startup("ws_accepted", correlation_id, job_id, started_at)

    if runtime is None:
        _log_voice_startup(
            "voice_runtime_unavailable_session",
            correlation_id,
            job_id,
            started_at,
            reason="adc_or_client_initialization_failed",
        )
        await websocket.send_json(
            {
                "type": "status",
                "status": "error",
                "message": (
                    "Gemini Live is unavailable because Google credentials could not "
                    "be initialized. Normal FixFlow APIs remain available."
                ),
            }
        )
        await websocket.close(code=1013)
        db.close()
        return

    if demo_role.lower() != "technician":
        _log_voice_startup("authorization_failed", correlation_id, job_id, started_at, reason="non_technician")
        await websocket.send_json({"type": "status", "status": "error", "message": "Demo technician access required."})
        await websocket.close(code=4403)
        db.close()
        return
    try:
        job_instance = _check_assigned_job(db, job_id)
    except Exception as error:
        _log_voice_startup(
            "authorization_failed",
            correlation_id,
            job_id,
            started_at,
            error_type=type(error).__name__,
        )
        await websocket.send_json({"type": "status", "status": "error", "message": str(error)})
        await websocket.close(code=4403 if isinstance(error, PermissionError) else 4404)
        db.close()
        return

    _log_voice_startup("authorization_completed", correlation_id, job_id, started_at)

    pending: list[dict[str, Any] | None] = [None]
    response_task: asyncio.Task[None] | None = None
    browser_receive_task: asyncio.Task[dict[str, Any]] | None = None
    gemini_established = False
    gemini_connect_initiated = False
    response_failure_logged = False
    timing_context_token = None
    await websocket.send_json({"type": "status", "status": "connecting"})
    try:
        _log_voice_startup(
            "genai_client_reused",
            correlation_id,
            job_id,
            started_at,
            worker_id=runtime.worker_id,
            client_initialization_ms=runtime.client_initialization_ms,
            credential_discovery_ms=runtime.credential_discovery_ms,
            startup_token_refresh_ms=runtime.startup_token_refresh_ms,
        )

        job_detail = get_job_detail(db, job_id)
        if job_detail is None:
            raise ValueError("Job not found.")
        _log_voice_startup("job_lookup_completed", correlation_id, job_id, started_at)

        await ensure_voice_credentials_fresh(
            runtime,
            correlation_id,
            job_id,
            started_at,
        )
        gemini_connect_initiated = True
        _log_voice_startup("gemini_connection_initiated", correlation_id, job_id, started_at)
        connection_initiated_at = time.perf_counter()
        _log_voice_startup("websocket_connection_initiated", correlation_id, job_id, started_at)
        timing_context_token = _voice_connection_timing.set(
            {
                "session_id": correlation_id,
                "job_id": job_id,
                "started_at": started_at,
                "connection_initiated_at": connection_initiated_at,
                "setup_request_finished_at": None,
                "setup_complete_received_at": None,
            }
        )
        live_context = runtime.client.aio.live.connect(
            model=LIVE_MODEL,
            config=live_config(
                job_id,
                job_detail["job"],
                compatible_parts=compatible_inventory_parts(db, job_instance),
            ),
        )
        async with _preserve_live_context_error(
            live_context,
            correlation_id,
            job_id,
            started_at,
        ) as session:
            gemini_established = True
            connected_at = time.perf_counter()
            _log_voice_startup(
                "gemini_connection_established",
                correlation_id,
                job_id,
                started_at,
                phase_ms=round((connected_at - connection_initiated_at) * 1000, 2),
            )
            setup_complete_at = _voice_connection_timing.get().get(
                "setup_complete_received_at"
            )
            if setup_complete_at is not None:
                _log_voice_startup(
                    "setup_complete_processed",
                    correlation_id,
                    job_id,
                    started_at,
                    phase_ms=round((connected_at - setup_complete_at) * 1000, 2),
                )
            await websocket.send_json({"type": "status", "status": "connected"})
            _log_voice_startup("ready_event_sent", correlation_id, job_id, started_at)

            job = job_detail["job"]
            startup_context = (
                "The technician opened voice reporting from this job's Details page. "
                "The active job is already selected; do not ask for its ID. "
                "Current persisted job: "
                f"{json.dumps({key: job.get(key) for key in ('id', 'title', 'status', 'reportedIssue', 'appliance')}, ensure_ascii=True)}. "
                "Start by greeting the technician and asking how you can help with this job."
            )
            await session.send_client_content(
                turns=types.Content(
                    role="user",
                    parts=[types.Part(text=startup_context)],
                ),
                turn_complete=True,
            )
            _log_voice_startup("startup_context_sent", correlation_id, job_id, started_at)
            response_task = asyncio.create_task(
                _stream_live_responses(websocket, session, db, job_id, pending)
            )
            browser_receive_task = asyncio.create_task(websocket.receive())
            cleanup_reason = "handler_exit"
            try:
                while True:
                    done, _ = await asyncio.wait(
                        {response_task, browser_receive_task},
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    if response_task in done:
                        if response_task.cancelled():
                            _log_voice_startup(
                                "gemini_response_task_cancelled_unexpectedly",
                                correlation_id,
                                job_id,
                                started_at,
                            )
                            raise RuntimeError("Gemini response task was cancelled unexpectedly.")
                        try:
                            response_task.result()
                        except Exception as error:
                            response_failure_logged = True
                            error_code = getattr(error, "code", None)
                            is_upstream_close = (
                                isinstance(error, APIError)
                                and isinstance(error_code, int)
                                and 1000 <= error_code <= 4999
                                and getattr(error, "status", None) is None
                            )
                            _log_voice_exception(
                                "gemini_upstream_closed" if is_upstream_close else "gemini_response_task_failed",
                                error,
                                correlation_id,
                                job_id,
                                started_at,
                            )
                            raise
                        raise RuntimeError("Gemini response task ended unexpectedly.")

                    active_receive_task = browser_receive_task
                    browser_receive_task = None
                    try:
                        message = active_receive_task.result()
                    except WebSocketDisconnected as error:
                        cleanup_reason = "browser_disconnect"
                        raise WebSocketDisconnect(code=1000) from error
                    if message.get("type") == "websocket.disconnect":
                        cleanup_reason = "browser_disconnect"
                        raise WebSocketDisconnect(
                            code=int(message.get("code", 1000)),
                            reason=str(message.get("reason", "")),
                        )
                    audio_data = message.get("bytes")
                    if audio_data is not None:
                        if pending[0] is None:
                            await session.send_realtime_input(
                                audio=types.Blob(
                                    data=audio_data,
                                    mime_type="audio/pcm;rate=16000",
                                )
                            )
                        browser_receive_task = asyncio.create_task(websocket.receive())
                        continue

                    text = message.get("text")
                    if text:
                        try:
                            control = json.loads(text)
                        except json.JSONDecodeError:
                            control = {}
                        if control.get("type") in ("confirm_visit", "confirm_action") and pending[0] is not None:
                            active = pending[0]
                            try:
                                if active["kind"] == "visit":
                                    result = confirm_pending_visit(
                                        db,
                                        job_id,
                                        active,
                                        str(control.get("confirmationId", "")),
                                        control.get("approved") is True,
                                    )
                                elif control.get("confirmationId") != active["confirmation_id"]:
                                    raise ValueError("Confirmation does not match the pending action.")
                                elif control.get("approved") is True:
                                    updated_job = update_job_status_for_technician(
                                        db,
                                        job_id,
                                        active["status"],
                                        active["reason"],
                                        DEMO_TECHNICIAN["name"],
                                    )
                                    detail = get_job_detail(db, job_id)
                                    result = {"success": True, "job": detail["job"] if detail else updated_job}
                                else:
                                    result = None
                                pending[0] = None
                                if result is None:
                                    result = {"cancelled": True}
                                    await websocket.send_json({"type": "confirmation_cancelled"})
                                elif active["kind"] == "job_status":
                                    await websocket.send_json({"type": "job_status_updated", **result})
                                else:
                                    detail = get_job_detail(db, job_id)
                                    await websocket.send_json(
                                        {
                                            "type": "visit_recorded",
                                            "visitReport": result["visitReport"],
                                            "purchaseRequest": result["purchaseRequest"],
                                            "jobDetail": detail,
                                        }
                                    )
                            except Exception as error:
                                result = _tool_error(error)
                                await websocket.send_json({"type": "error", "message": result["error"]})

                            await session.send_tool_response(
                                function_responses=[
                                    types.FunctionResponse(
                                        id=active["call_id"],
                                        name=active["call_name"],
                                        response=result,
                                    )
                                ]
                            )
                    browser_receive_task = asyncio.create_task(websocket.receive())
            except WebSocketDisconnect:
                cleanup_reason = "browser_disconnect"
                raise
            except asyncio.CancelledError:
                cleanup_reason = "server_shutdown_or_handler_cancellation"
                raise
            finally:
                _log_voice_startup(
                    "application_cleanup_started",
                    correlation_id,
                    job_id,
                    started_at,
                    reason=cleanup_reason,
                )
                await _cancel_and_await_task(
                    browser_receive_task,
                    "browser_receive",
                    correlation_id,
                    job_id,
                    started_at,
                )
                await _cancel_and_await_task(
                    response_task,
                    "gemini_response",
                    correlation_id,
                    job_id,
                    started_at,
                    exception_already_reported=response_failure_logged,
                )
    except WebSocketDisconnect as error:
        _log_voice_startup(
            "browser_disconnected",
            correlation_id,
            job_id,
            started_at,
            close_code=getattr(error, "code", None),
            close_reason=_sanitize_log_text(getattr(error, "reason", None)),
        )
    except asyncio.CancelledError:
        _log_voice_startup("server_shutdown_or_handler_cancelled", correlation_id, job_id, started_at)
        raise
    except Exception as error:
        if not response_failure_logged:
            if gemini_connect_initiated and not gemini_established:
                event = "gemini_handshake_failed"
            elif gemini_established:
                event = "gemini_session_failed"
            else:
                event = "voice_session_setup_failed"
            _log_voice_exception(event, error, correlation_id, job_id, started_at)
        try:
            await websocket.send_json(
                {
                    "type": "status",
                    "status": "error",
                    "message": "Gemini Live session ended unexpectedly.",
                }
            )
            await websocket.close(code=1011)
        except WebSocketDisconnect as send_error:
            _log_voice_startup(
                "browser_unavailable_after_gemini_failure",
                correlation_id,
                job_id,
                started_at,
                close_code=getattr(send_error, "code", None),
            )
        except Exception as send_error:
            _log_voice_exception(
                "failure_notification_failed",
                send_error,
                correlation_id,
                job_id,
                started_at,
            )
    finally:
        if timing_context_token is not None:
            _voice_connection_timing.reset(timing_context_token)
        _log_voice_startup("ws_session_ended", correlation_id, job_id, started_at)
        db.close()


logger = logging.getLogger("uvicorn.error")


def _sanitize_log_text(value: Any, limit: int = 240) -> str | None:
    if value is None:
        return None
    text = re.sub(r"[\r\n\x00-\x1f]+", " ", str(value))
    text = re.sub(
        r"(?i)(authorization|api[_-]?key|access[_-]?token)\s*[:=]\s*(?:bearer\s+)?[^\s,;]+",
        r"\1=[REDACTED]",
        text,
    )
    text = re.sub(r"(?i)\bbearer\s+[A-Za-z0-9._~+/-]+=*", "Bearer [REDACTED]", text)
    text = re.sub(r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b", "[EMAIL REDACTED]", text)
    text = re.sub(r"\b(?:\+?\d[\d ()-]{6,}\d)\b", "[NUMBER REDACTED]", text)
    return text[:limit]


def _log_voice_exception(
    event: str,
    error: Exception,
    session_id: str,
    job_id: str,
    started_at: float,
) -> None:
    sdk_code = getattr(error, "code", None)
    sdk_status = _sanitize_log_text(getattr(error, "status", None), limit=80)
    reason = getattr(error, "reason", None)
    if reason is None and isinstance(sdk_code, int) and 1000 <= sdk_code <= 4999:
        reason = getattr(error, "details", None)
    if reason is None:
        reason = getattr(error, "message", None)

    payload = {
        "log_type": "voice_lifecycle",
        "event": event,
        "session_id": session_id,
        "job_id": job_id,
        "elapsed_ms": round((time.perf_counter() - started_at) * 1000, 2),
        "exception_type": type(error).__name__,
        "sdk_code": sdk_code if isinstance(sdk_code, (int, str)) else None,
        "sdk_status": sdk_status,
        "reason": _sanitize_log_text(reason),
    }
    safe_message = _sanitize_log_text(str(error)) or "Unspecified error"
    logger.exception(
        json.dumps(payload, ensure_ascii=True),
        exc_info=(type(error), Exception(safe_message), error.__traceback__),
    )


async def _cancel_and_await_task(
    task: asyncio.Task[Any] | None,
    task_name: str,
    session_id: str,
    job_id: str,
    started_at: float,
    exception_already_reported: bool = False,
) -> None:
    if task is None:
        return
    if not task.done():
        _log_voice_startup(
            "application_cleanup_task_cancel_requested",
            session_id,
            job_id,
            started_at,
            task_name=task_name,
        )
        task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        _log_voice_startup(
            "application_cleanup_task_cancelled",
            session_id,
            job_id,
            started_at,
            task_name=task_name,
        )
    except Exception as error:
        if not exception_already_reported:
            _log_voice_exception(
                "cleanup_task_failed",
                error,
                session_id,
                job_id,
                started_at,
            )


@asynccontextmanager
async def _preserve_live_context_error(
    context: Any,
    session_id: str,
    job_id: str,
    started_at: float,
):
    session = await context.__aenter__()
    try:
        yield session
    except BaseException as original_error:
        try:
            await context.__aexit__(
                type(original_error),
                original_error,
                original_error.__traceback__,
            )
        except asyncio.CancelledError:
            _log_voice_startup(
                "gemini_context_cleanup_cancelled",
                session_id,
                job_id,
                started_at,
            )
        except Exception as cleanup_error:
            _log_voice_exception(
                "gemini_context_cleanup_failed",
                cleanup_error,
                session_id,
                job_id,
                started_at,
            )
        raise
    else:
        await context.__aexit__(None, None, None)


def _log_voice_startup(
    event: str,
    session_id: str,
    job_id: str,
    started_at: float,
    **details: Any,
) -> None:
    payload: dict[str, Any] = {
        "log_type": "voice_startup",
        "event": event,
        "session_id": session_id,
        "job_id": job_id,
        "elapsed_ms": round((time.perf_counter() - started_at) * 1000, 2),
    }
    payload.update(details)
    logger.info(json.dumps(payload, ensure_ascii=True))