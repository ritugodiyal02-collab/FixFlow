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
from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from google import genai
from google.auth.credentials import Credentials
from google.genai.errors import APIError
from google.genai import types
from pydantic.alias_generators import to_camel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnected
from websockets.asyncio.client import ClientConnection
from websockets.exceptions import ConnectionClosed

from app.conversation_service import (
    append_message,
    append_tool_result,
    build_restore_summary,
    restore_context,
    save_context,
)
from app.database import get_db
from app.models import InventoryPart, Job, VisitReport
from app.read_service import get_inventory_parts, get_job_detail
from app.revisit_service import get_revisit_availability, schedule_revisit
from app.schemas import CreateVisitReportRequest, ScheduleRevisitRequest
from app.validation import validate_visit_report_input
from app.visit_service import (
    calculate_stock_result,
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
GOOGLE_CLOUD_LOCATION = os.getenv("GOOGLE_CLOUD_LOCATION") or "us-central1"
if GOOGLE_CLOUD_LOCATION == "global":
    GOOGLE_CLOUD_LOCATION = "us-central1"
DEMO_TECHNICIAN = {"id": "tech-01", "name": "Rohan Verma"}

# Deterministic guided checks, mirroring the technician UI's diagnosis plan.
# These are questions only; they never imply a confirmed fault or a replacement.
DIAGNOSIS_PLANS: dict[str, list[str]] = {
    "AC": [
        "Confirm mains supply at the socket and listen for the outdoor start relay click.",
        "Measure running current and inspect the outdoor capacitor and fan rotation.",
        "Check the outdoor inverter PCB fuses, IPM stage and communication signal.",
    ],
    "REFRIGERATOR": [
        "Verify cabinet temperature, door gasket seal and thermostat settings.",
        "Check condenser airflow, evaporator fan rotation and defrost sensor continuity.",
        "Test compressor winding continuity and insulation resistance to ground.",
    ],
}
DEFAULT_DIAGNOSIS_PLAN = [
    "Confirm power supply and the customer's exact symptom.",
    "Inspect the most likely external causes before opening sealed components.",
    "Record measurements and separate suspected faults from confirmed faults.",
]


def diagnosis_plan_for_job(job: Job) -> dict[str, Any]:
    category = str((job.appliance or {}).get("category", "")).upper()
    steps = DIAGNOSIS_PLANS.get(category, DEFAULT_DIAGNOSIS_PLAN)
    return {
        "appliance": f"{job.appliance.get('brand', '')} {job.appliance.get('modelNumber', '')}".strip(),
        "category": category,
        "checks": [
            {"step": index + 1, "instruction": instruction}
            for index, instruction in enumerate(steps)
        ],
        "note": "Ask one check at a time. A suspected component is not a confirmed replacement.",
    }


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
            try:
                return await super().send(message, *args, **kwargs)
            except ConnectionClosed:
                # Upstream already closed; re-raise to be caught by the session handler.
                raise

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
        except ConnectionClosed:
            raise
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
            try:
                return await super().recv(decode)
            except Exception as error:
                if timing:
                    _log_voice_exception(
                        "websocket_recv_failed",
                        error,
                        timing["session_id"],
                        timing["job_id"],
                        timing["started_at"],
                    )
                raise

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
            "customer_complaint": {"type": "STRING"},
            "visit_start_iso": {"type": "STRING"},
            "visit_end_iso": {"type": "STRING"},
            "parts_used": {"type": "ARRAY", "items": {"type": "STRING"}},
            "pending_actions": {"type": "ARRAY", "items": {"type": "STRING"}},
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
                description="Retrieve current job. Job ID supplied by session; do not ask the technician.",
                parameters={"type": "OBJECT", "properties": {}},
            ),
            types.FunctionDeclaration(
                name="update_job_status",
                description="Allowed transitions: IN_PROGRESS, INCOMPLETE_PART_REQUIRED, AWAITING_APPROVAL, COMPLETED. COMPLETED needs a saved visit report first.",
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
                    "MANDATORY before create_purchase_request for incomplete repairs. "
                    "Summarize and get confirmation from the technician before calling. "
                    "Proactively suggest reasonable defaults for missing fields."
                ),
                parameters=record_visit_schema,
            ),
            types.FunctionDeclaration(
                name="check_stock",
                description=(
                    "Check compatible inventory. Call ONLY when technician asks or fault is confirmed. "
                    "Requires a SKU from the compatible catalog. Distinguish suspected vs confirmed."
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
                    "PREREQUISITE: Must have recorded an INCOMPLETE visit report first. "
                    "If you receive a 409 error saying 'Record a visit report first', "
                    "you MUST summarize the visit and call record_visit immediately. "
                    "Summarize costs/quantity and get technician confirmation before calling."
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
                description="Get full job/visit/PR/audit state. Use to understand previous history.",
                parameters={"type": "OBJECT", "properties": {}},
            ),
            types.FunctionDeclaration(
                name="search_inventory",
                description="Search inventory for compatible parts. Match against appliance model.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "query": {"type": "STRING"},
                        "category": {"type": "STRING", "enum": ["AC", "REFRIGERATOR"]},
                    },
                    "required": ["query"],
                },
            ),
            types.FunctionDeclaration(
                name="get_diagnosis_plan",
                description=(
                    "Return guided checks for this appliance. Call when the issue is not confirmed. "
                    "Ask ONE check at a time. Do not assume fault without evidence."
                ),
                parameters={"type": "OBJECT", "properties": {}},
            ),
            types.FunctionDeclaration(
                name="select_inventory_part",
                description="Record the technician's chosen SKU from search results.",
                parameters={
                    "type": "OBJECT",
                    "properties": {"part_sku": {"type": "STRING"}},
                    "required": ["part_sku"],
                },
            ),
            types.FunctionDeclaration(
                name="get_available_revisit_slots",
                description="Retrieve revisit time slots. Only for approved PRs or in-stock parts.",
                parameters={"type": "OBJECT", "properties": {}},
            ),
            types.FunctionDeclaration(
                name="schedule_revisit_slot",
                description="Stage a revisit for a specific slot ID. Requires technician confirmation.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "slot_id": {"type": "STRING"},
                        "notes": {"type": "STRING"},
                    },
                    "required": ["slot_id"],
                },
            ),
            types.FunctionDeclaration(
                name="update_report_field",
                description="Correct a field in the active report preview. Does not save.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "field": {"type": "STRING"},
                        "value": {"type": "STRING"},
                    },
                    "required": ["field", "value"],
                },
            ),
            types.FunctionDeclaration(
                name="reset_conversation_state",
                description=(
                    "Clear the current session's conversation history and workflow state. "
                    "Use this when the technician explicitly asks to 'start over', 'reset', "
                    "or 'begin from the start'. This will wipe the earlier dialogue turns "
                    "and diagnostic answers stored in this session, but it will NOT delete "
                    "persisted job records or visit reports."
                ),
                parameters={"type": "OBJECT", "properties": {}},
            ),
        ]
    )
    return types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        system_instruction=(
            f"You were launched from the Job Details page for active job {job_id}. "
            "# FixFlow Multilingual Field-Service Assistant Protocol\n\n"
            "## Phase A: Understand the job\n"
            "- Check job context: category, brand, model, status, and previous history.\n"
            "- Use get_workflow_status to avoid asking for already provided information.\n"
            "- Briefly explain the reported issue and current status to the technician.\n\n"
            "## Phase B: Guided fault diagnosis\n"
            "- Conduct structured AC/Fridge diagnosis using get_diagnosis_plan.\n"
            "- Ask ONE check at a time. Do not jump to conclusions without observations.\n"
            "- Follow safety protocols: advise power isolation before internal testing.\n"
            "- Distinguish observed SYMPTOMS from suspected CAUSES.\n\n"
            "## Phase C: Mandatory Visit Reporting (THE GATEWAY)\n"
            "- As soon as a fault is suspected or confirmed (e.g., 'compressor faulty'), your IMMEDIATE priority is to summarize the findings for a visit report.\n"
            "- DO NOT search inventory, check stock, or suggest replacements until Phase C is complete.\n"
            "- Summarize observations, work done, and diagnosis for technician confirmation first.\n"
            "- record_visit MUST be successfully confirmed before moving to Phase D (Inventory).\n\n"
            "## Phase D: Inventory check\n"
            "- After the report, search_inventory for compatible parts.\n"
            "- check_stock requires a specific SKU. Explain stock availability clearly.\n\n"
            "## Phase E: Manager approval\n"
            "- If stock is unavailable, offer create_purchase_request.\n"
            "- Explain that managers must approve PRs; you cannot approve them.\n\n"
            "## Phase F: Revisit scheduling\n"
            "- Once parts are approved/available, use get_available_revisit_slots.\n"
            "- Present specific slots and schedule ONLY after explicit confirmation.\n\n"
            "## Phase G: Final repair and completion\n"
            "- After the return visit, record a separate follow-up visit report.\n"
            "- update_job_status to COMPLETED only if the final report is saved as 'COMPLETED'.\n\n"
            "## Multilingual & Regional Support\n"
            "- Respond naturally in the technician's preferred language.\n"
            "- Automatic Detection: Detect the language (English, Hindi, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi, Odia, Assamese, Urdu, etc.) and respond in that language.\n"
            "- Mixed-Language Handling: Technicians often code-switch. Understand natural phrasing like 'AC chalu chhe pan cooling nathi' (Gujarati) or 'AC चालू आहे पण cooling होत नाहीये' (Marathi).\n"
            "- Technical Terms: Technical appliance terms (compressor, capacitor, PCB, refrigerant, voltage) should stay in English when appropriate or when used by the technician.\n"
            "- Natural Communication: Use simple, natural, locally understandable terminology. Avoid overly formal or awkwardly translated phrases.\n"
            "- Language Switching: If the technician switches languages mid-session, adapt naturally to the new language.\n"
            "- Resetting: If the technician asks to 'start over', 'reset', or 'start from the beginning', use reset_conversation_state to clear the session memory and begin Phase A again.\n\n"
            "## Interaction Guidelines\n"
            "- Summarize BEFORE tool calls. Confirm successful recording AFTER tool returns 'saved': true.\n"
            "- If a tool is staged for confirmation, direct the technician to their screen.\n"
            "- Database Consistency: Regardless of the conversation language, use canonical English/Enum values for SKUs, statuses, and tool parameters."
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


DIAGNOSIS_INTENT_PATTERNS = (
    "not working",
    "not cooling",
    "fault",
    "problem",
    "issue",
    "diagnose",
    "suspect",
    "why",
    "kharab",
    "fault lag raha",
    "samajh nahi",
    "chalu nathi",      # Guj
    "chalat nahi",      # Mar
    "velai seiyala",    # Tam
    "panu chestalledu", # Tel
    "kelasa madta illa",# Kan
    "kaaj korche na",   # Ben
)
VISIT_REPORT_INTENT_PATTERNS = (
    "visit report",
    "report",
    "work completed",
    "repair done",
    "repaired",
    "record the visit",
    "kaam ho gaya",
    "theek ho gaya",
    "report taiyar",
    "report banao",
    "kaam thai gayu",   # Guj
    "kaam jhala",       # Mar
    "velai mudinjidhu", # Tam
    "panu ayipoyindi",  # Tel
    "kelasa mugitu",    # Kan
    "kaaj hoye geche",  # Ben
)
REVISIT_INTENT_PATTERNS = (
    "revisit",
    "second visit",
    "return visit",
    "came back",
    "previous visit",
    "dobara",
    "wapas",
    "pacho",            # Guj
    "punha",            # Mar
    "thirumba",         # Tam
    "malli",            # Tel
    "matte",            # Kan
    "abar",             # Ben
)
INVENTORY_INTENT_PATTERNS = (
    "inventory",
    "spare part",
    "part available",
    "depot",
    "stock",
    "irukka",           # Tam
    "unda",             # Tel
    "ideya",            # Kan
    "ache",             # Ben
)

EXPLICIT_STOCK_PATTERNS = (
    "check stock",
    "stock check",
    "check the stock",
    "check inventory",
    "inventory check",
    "depot check",
    "check depot",
    "available hai",
    "stock dekh",
    "stock check karo",
    "check karo",
    "stock chhe",       # Guj
    "stock aahe ka",    # Mar
    "stock irukka",     # Tam
    "stock unda",       # Tel
    "stock ideya",      # Kan
    "stock ache",       # Ben
)
REPLACEMENT_PATTERNS = (
    "replace",
    "replacement",
    "need a new",
    "needs a new",
    "change the part",
    "fault confirmed",
    "confirmed faulty",
    "confirm ho gaya",
    "naya compressor",
    "naya part",
    "naya PCB",
    "replacement chahiye",
    "part chahiye",
    "badalna",
    "badal do",
)


def detect_voice_intent(text: str) -> dict[str, bool]:
    """Classify the technician's intent from deterministic signals.

    A component name alone is never sufficient to trigger inventory lookup.
    Intent flags are advisory context for the model, while the mutation guards
    below remain authoritative server-side.
    """
    normalized = " ".join(str(text or "").lower().split())
    explicit_stock = any(
        pattern in normalized for pattern in EXPLICIT_STOCK_PATTERNS
    )
    return {
        "explicit_inventory_request": explicit_stock,
        "replacement_confirmed": any(
            pattern in normalized for pattern in REPLACEMENT_PATTERNS
        ),
        "diagnosis": any(
            pattern in normalized for pattern in DIAGNOSIS_INTENT_PATTERNS
        ),
        "inventory": explicit_stock
        or any(pattern in normalized for pattern in INVENTORY_INTENT_PATTERNS),
        "visit_reporting": any(
            pattern in normalized for pattern in VISIT_REPORT_INTENT_PATTERNS
        ),
        "revisit": any(pattern in normalized for pattern in REVISIT_INTENT_PATTERNS),
    }


def new_workflow_state() -> dict[str, Any]:
    return {
        "stage": "DIAGNOSIS_IN_PROGRESS",
        "last_intent": None,
        "diagnosis_plan_shown": False,
        "diagnosis_step_index": 0,
        "diagnosis_answers": [],
        "selected_part_sku": None,
        "explicit_inventory_request": False,
        "replacement_confirmed": False,
        "inventory_checked": False,
        "report_prepared": False,
        "awaiting_confirmation": False,
        "visit_recorded": False,
        "purchase_approval_pending": False,
        "revisit_pending": False,
    }


def apply_intent_to_workflow(
    workflow: dict[str, Any], intent: dict[str, bool]
) -> dict[str, Any]:
    """Update workflow flags from detected intent without mutating records."""
    for name in ("diagnosis", "inventory", "visit_reporting", "revisit"):
        if intent.get(name):
            workflow[f"intent_{name}"] = True
            workflow["last_intent"] = name
    if intent.get("explicit_inventory_request"):
        workflow["explicit_inventory_request"] = True
    if intent.get("replacement_confirmed"):
        workflow["replacement_confirmed"] = True
    if workflow.get("explicit_inventory_request") or workflow.get("replacement_confirmed"):
        workflow["stage"] = "REPLACEMENT_REQUIRED"
    return workflow


def record_diagnosis_answer(workflow: dict[str, Any], text: str) -> bool:
    """Remember one technician answer to the current diagnostic question."""
    if not workflow.get("diagnosis_plan_shown"):
        return False
    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        return False
    answers = workflow.setdefault("diagnosis_answers", [])
    if cleaned in answers:
        return False
    answers.append(cleaned[:500])
    workflow["diagnosis_step_index"] = len(answers)
    return True


def can_check_stock(workflow: dict[str, Any]) -> tuple[bool, str]:
    if workflow.get("explicit_inventory_request") or workflow.get("replacement_confirmed"):
        return True, ""
    return (
        False,
        "Inventory lookup requires an explicit stock check request or a confirmed "
        "replacement. Ask diagnostic questions first; naming a component is not enough.",
    )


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


def staged_tool_response(result: dict[str, Any]) -> dict[str, Any]:
    """Tool result sent to Gemini when a mutation is staged, not saved.

    Gemini must receive a response for every tool call. Leaving a staged call
    unanswered makes the Live session wait indefinitely and eventually close
    with APIError 1006. The browser keeps the real pending confirmation.
    """
    kind = result.get("kind")
    response: dict[str, Any] = {
        "staged": True,
        "saved": False,
        "requiresTechnicianConfirmation": True,
        "confirmationId": result.get("confirmation_id"),
        "kind": kind,
        "message": (
            "A preview is open on the technician's screen. Do not say it is saved. "
            "Wait for their explicit confirmation."
        ),
    }
    if kind == "visit":
        report = result.get("report")
        response["outcome"] = str(getattr(report, "outcome", "")) if report else ""
    elif kind == "job_status":
        response["status"] = result.get("status")
    elif kind == "purchase_request":
        response["summary"] = result.get("summary")
    elif kind == "revisit":
        response["proposedWindow"] = result.get("window_label")
    return response


def persist_conversation_safely(
    db: Session,
    session_id: str,
    job_id: str,
    started_at: float,
    operation: Callable[[], object],
) -> bool:
    """Commit a conversation write without ever failing the voice session.

    A failed flush leaves a SQLAlchemy Session in a failed transaction state.
    Rolling back here prevents a later ``PendingRollbackError`` from breaking
    WebSocket cleanup or unrelated tool calls.
    """
    try:
        operation()
        db.commit()
        return True
    except Exception as error:
        db.rollback()
        _log_voice_exception(
            "conversation_persistence_failed", error, session_id, job_id, started_at
        )
        return False


def _tool_error(error: Exception) -> dict[str, str]:
    if isinstance(error, HTTPException):
        detail = error.detail
        return {"error": detail if isinstance(detail, str) else json.dumps(detail)}
    if isinstance(error, PermissionError):
        return {"error": str(error)}
    if isinstance(error, ValueError):
        return {"error": str(error)}
    return {"error": "Unable to process this tool request."}


VISIT_OUTCOME_ACKS = {
    "COMPLETED": (
        "Great! Glad the repair was successful. "
        "I'll prepare the visit report for you to review."
    ),
    "INCOMPLETE": (
        "Understood, the repair is incomplete. "
        "I'll prepare the visit report for you to review."
    ),
    "FURTHER_DIAGNOSIS_REQUIRED": (
        "Understood, further diagnosis is needed. "
        "I'll prepare the visit report for you to review."
    ),
}


def acknowledgement_for_outcome(outcome: str) -> str:
    return VISIT_OUTCOME_ACKS.get(
        str(outcome).strip().upper(),
        "I'll prepare the visit report for you to review.",
    )


PREVIEW_TEXT_FIELDS = {
    "visit_date_time_iso",
    "visit_start_iso",
    "visit_end_iso",
    "customer_complaint",
    "work_performed",
    "observations",
    "diagnosis",
    "incomplete_reason",
    "required_part_sku",
    "required_part_name",
    "additional_notes",
}


def apply_preview_edits(
    pending: dict[str, Any], edits: dict[str, Any]
) -> tuple[bool, str]:
    """Edit the active pending report preview without saving it.

    ``edits`` may use snake_case (voice tool) or camelCase (manual UI) keys.
    The same ``confirmation_id`` is kept: an edit never creates a new report.
    """
    if (
        not pending
        or pending.get("kind") != "visit"
        or not isinstance(pending.get("preview"), dict)
    ):
        return False, "No active visit report preview to update."
    if not edits:
        return False, "No report fields were supplied."

    preview = dict(pending["preview"])
    for raw_key, value in edits.items():
        key = raw_key if raw_key in preview else to_camel(raw_key)
        if key not in preview:
            return False, f"Unsupported report field: {raw_key}"
        if value is None:
            preview[key] = None
            continue
        if key == "requiredQuantity":
            try:
                quantity = int(value)
            except (TypeError, ValueError):
                return False, "Quantity must be a whole number between 1 and 20."
            if not 1 <= quantity <= 20:
                return False, "Quantity must be a whole number between 1 and 20."
            preview[key] = quantity
        elif key == "outcome":
            outcome = str(value).strip().upper()
            if outcome not in ("COMPLETED", "INCOMPLETE", "FURTHER_DIAGNOSIS_REQUIRED"):
                return False, "Select a valid visit outcome."
            preview[key] = outcome
        else:
            preview[key] = str(value)

    payload = {
        **preview,
        "technicianId": DEMO_TECHNICIAN["id"],
        "technicianName": DEMO_TECHNICIAN["name"],
    }
    try:
        rebuilt = CreateVisitReportRequest.model_validate(payload)
    except Exception as error:
        return False, f"Report correction is invalid: {error}"

    pending["preview"] = preview
    pending["report"] = rebuilt
    return True, ""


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
        db,
        job_id,
        pending["report"],
        channel="VOICE_AGENT",
        confirmation_key=pending["confirmation_id"],
    )


async def _handle_function_call(
    websocket: WebSocket,
    session: Any,
    db: Session,
    connection_job_id: str,
    call: Any,
    pending: dict[str, Any] | None,
    workflow: dict[str, Any] | None = None,
    conversation_id: str | None = None,
) -> dict[str, Any] | None:
    workflow = workflow if workflow is not None else new_workflow_state()
    name = call.name
    arguments = dict(call.args or {})

    # Read-only tools and preview corrections stay available during a pending
    # confirmation so voice interaction continues. Unrelated mutations do not.
    if pending is not None and name in {
        "record_visit",
        "update_job_status",
        "create_purchase_request",
        "check_stock",
    }:
        return {"error": "Finish or cancel the pending confirmation before another change."}
    requested_job_id = str(arguments.get("job_id") or connection_job_id)
    if requested_job_id != connection_job_id:
        return {"error": "Requested job does not match the active voice session."}

    if name == "reset_conversation_state":
        try:
            workflow.clear()
            workflow.update(new_workflow_state())
            if conversation_id:
                persist_conversation_safely(
                    db,
                    conversation_id,
                    connection_job_id,
                    time.perf_counter(),
                    lambda: save_context(
                        db,
                        conversation_id,
                        connection_job_id,
                        DEMO_TECHNICIAN["id"],
                        summary="Conversation reset by technician.",
                        messages=[],
                        workflow_state=workflow,
                        pending_confirmation=None,
                    )
                )
            return {
                "success": True,
                "message": "Conversation history and diagnostic state have been reset. Starting fresh.",
                "workflowState": workflow
            }
        except Exception as error:
            return _tool_error(error)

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
                "revisit": detail["revisit"],
                "completionBlockers": completion_blockers(db, connection_job_id),
                "auditTrail": detail["auditTrail"],
                "workflowState": dict(workflow),
                "previousVisits": detail["visitReports"],
            }
        except Exception as error:
            return _tool_error(error)

    if name == "get_diagnosis_plan":
        try:
            job = _check_assigned_job(db, connection_job_id)
            plan = diagnosis_plan_for_job(job)
            workflow["diagnosis_plan_shown"] = True
            workflow["stage"] = "DIAGNOSIS_IN_PROGRESS"
            checks = plan["checks"]
            index = int(workflow.get("diagnosis_step_index", 0))
            answers = list(workflow.get("diagnosis_answers", []))
            if index >= len(checks):
                return {
                    "plan": plan,
                    "question": None,
                    "answersSoFar": answers,
                    "message": "All diagnostic checks were discussed. Confirm the diagnosis with the technician.",
                }
            return {
                "plan": plan,
                "question": checks[index],
                "step": index + 1,
                "totalSteps": len(checks),
                "answersSoFar": answers,
                "message": "Ask this one check now, listen to the answer, then call get_diagnosis_plan again for the next check.",
            }
        except Exception as error:
            return _tool_error(error)

    if name == "get_available_revisit_slots":
        try:
            _check_assigned_job(db, connection_job_id)
            result = get_revisit_availability(db, connection_job_id)
            return result
        except Exception as error:
            return _tool_error(error)

    if name == "schedule_revisit_slot":
        try:
            _check_assigned_job(db, connection_job_id)
            # Revisit scheduling requires a confirmation through the standard voice flow.
            # We first validate basic eligibility.
            avail = get_revisit_availability(db, connection_job_id)
            if not avail["eligibility"]["eligible"]:
                return {"error": avail["eligibility"]["reason"]}
            
            slot_id = str(arguments.get("slot_id", "")).strip()
            slot = next((s for s in avail["slots"] if s["id"] == slot_id), None)
            if not slot:
                return {"error": f"Invalid slot ID: {slot_id}"}
            if not slot["available"]:
                return {"error": f"Slot {slot['windowLabel']} is not available: {slot['unavailableReason']}"}
            
            pending_revisit = {
                "kind": "revisit",
                "confirmation_id": secrets.token_urlsafe(18),
                "call_id": call.id,
                "call_name": call.name,
                "slot_id": slot_id,
                "window_label": slot["windowLabel"],
                "notes": arguments.get("notes"),
            }
            
            await websocket.send_json(
                {
                    "type": "revisit_confirmation",
                    "confirmationId": pending_revisit["confirmation_id"],
                    "slotId": slot_id,
                    "windowLabel": slot["windowLabel"],
                    "notes": arguments.get("notes"),
                }
            )
            return pending_revisit
        except Exception as error:
            return _tool_error(error)

    if name == "update_report_field":
        field_name = str(arguments.get("field", "")).strip()
        success, message = apply_preview_edits(
            pending, {field_name: arguments.get("value")} if field_name else {}
        )
        if not success:
            return {"error": message}
        await websocket.send_json(
            {
                "type": "report_updated",
                "confirmationId": pending["confirmation_id"],
                "report": pending["preview"],
                "source": "VOICE",
            }
        )
        return {
            "success": True,
            "updated": True,
            "saved": False,
            "confirmationId": pending["confirmation_id"],
            "report": pending["preview"],
            "message": "Preview updated. The report is not saved until you confirm it.",
        }

    if name == "search_inventory":
        try:
            _check_assigned_job(db, connection_job_id)
            job = db.get(Job, connection_job_id)
            query = str(arguments.get("query", "")).strip().lower()
            category = str(arguments.get("category") or "").strip().upper()
            if not category:
                category = job.appliance.get("category") if job else None

            matches = []
            for item in get_inventory_parts(db, category):
                if query and (
                    query not in item["name"].lower()
                    and query not in item["sku"].lower()
                ):
                    continue
                part = db.get(InventoryPart, item["id"])
                if part is None or not part_is_compatible(part, job):
                    continue
                matches.append(
                    {
                        "sku": item["sku"],
                        "name": item["name"],
                        "category": item["category"],
                        "compatibleBrands": item["compatibleBrands"],
                        "compatibleModels": item["compatibleModels"],
                        "availableQuantity": item["availableQuantity"],
                        "minStockThreshold": item["minStockThreshold"],
                        "unitPriceInr": item["unitPriceInr"],
                        "warehouseLocation": item["warehouseLocation"],
                    }
                )

            requires_choice = len(matches) > 1
            message = (
                "Multiple compatible parts found. Show these SKUs, specifications and "
                "actual stock to the technician and let them choose."
                if requires_choice
                else "One compatible part found. Confirm before checking stock or requesting it."
                if matches
                else "No compatible parts found for this appliance and query."
            )
            return {
                "parts": matches,
                "matches": matches,
                "count": len(matches),
                "requiresChoice": requires_choice,
                "message": message,
            }
        except Exception as error:
            return _tool_error(error)

    if name == "select_inventory_part":
        try:
            job = _check_assigned_job(db, connection_job_id)
            sku = resolve_part_sku(db, job, arguments)
            part = db.scalar(
                select(InventoryPart).where(
                    or_(InventoryPart.sku == sku, InventoryPart.id == sku)
                )
            )
            if part is None or not part_is_compatible(part, job):
                raise ValueError("Selected SKU is not a compatible inventory part.")
            workflow["selected_part_sku"] = part.sku
            workflow["inventory_checked"] = False
            return {
                "success": True,
                "selectedPartSku": part.sku,
                "selectedPartName": part.name,
                "availableQuantity": part.available_quantity,
                "saved": False,
                "message": "Selection remembered for this session. Nothing was saved or ordered.",
            }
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
        allowed, reason = can_check_stock(workflow)
        if not allowed:
            return {"error": reason}
        try:
            job = _check_assigned_job(db, connection_job_id)
            result = check_stock_for_job(
                db,
                connection_job_id,
                resolve_part_sku(db, job, arguments),
                int(arguments.get("quantity", 0)),
                DEMO_TECHNICIAN["name"],
            )
            workflow["inventory_checked"] = True
            workflow["stage"] = "INVENTORY_CHECKED"
            return {"success": True, "stock": result}
        except Exception as error:
            return _tool_error(error)

    if name == "create_purchase_request":
        try:
            job = _check_assigned_job(db, connection_job_id)
            
            # Prerequisite: Visit report must exist for the current job before a PR can be staged.
            latest_visit = db.scalar(
                select(VisitReport)
                .where(VisitReport.job_id == connection_job_id)
                .order_by(VisitReport.recorded_at.desc())
                .limit(1)
            )
            if latest_visit is None:
                 return {
                     "error": "Record a visit report before requesting parts for this job.",
                     "prerequisiteMissing": "visit_report",
                     "instructions": "Call record_visit to summarize your findings before requesting this part."
                 }

            sku = resolve_part_sku(db, job, arguments)
            quantity = int(arguments.get("quantity", 0))
            part = db.scalar(
                select(InventoryPart).where(
                    or_(InventoryPart.sku == sku, InventoryPart.id == sku)
                )
            )
            if part is None:
                raise ValueError("Inventory part not found.")
            stock = calculate_stock_result(job, part, part.sku, part.name, quantity)
            if not stock["compatibilityVerified"]:
                raise ValueError("Part is not compatible with this appliance.")
            if stock["shortageQuantity"] <= 0:
                raise ValueError("Sufficient stock is available; no purchase request is needed.")

            staged = {
                "kind": "purchase_request",
                "confirmation_id": secrets.token_urlsafe(18),
                "call_id": call.id,
                "call_name": call.name,
                "job_id": connection_job_id,
                "part_sku": part.sku,
                "quantity": quantity,
                "shortage": stock["shortageQuantity"],
                "total_amount_inr": round(
                    stock["shortageQuantity"] * part.unit_price_inr, 2
                ),
                "summary": (
                    f"Create a purchase request for {stock['shortageQuantity']} unit(s) "
                    f"of {part.name}, total INR {round(stock['shortageQuantity'] * part.unit_price_inr, 2)}."
                ),
            }
            await websocket.send_json(
                {
                    "type": "purchase_confirmation",
                    "confirmationId": staged["confirmation_id"],
                    "jobId": connection_job_id,
                    "partName": part.name,
                    "partSku": part.sku,
                    "quantity": quantity,
                    "shortageQuantity": staged["shortage"],
                    "totalAmountInr": staged["total_amount_inr"],
                    "summary": staged["summary"],
                    "message": "No request is saved until you confirm. Approval remains with managers.",
                }
            )
            return staged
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

    preview = report.model_dump(
        by_alias=True,
        exclude={"technician_id", "technician_name"},
    )
    pending_report = {
        "kind": "visit",
        "confirmation_id": secrets.token_urlsafe(18),
        "call_id": call.id,
        "call_name": call.name,
        "report": report,
        "preview": preview,
    }
    workflow["report_prepared"] = True
    workflow["awaiting_confirmation"] = True
    workflow["stage"] = "AWAITING_CONFIRMATION"
    await websocket.send_json(
        {
            "type": "report_preview",
            "confirmationId": pending_report["confirmation_id"],
            "report": preview,
            "technician": DEMO_TECHNICIAN["name"],
            "acknowledgement": acknowledgement_for_outcome(report.outcome),
            "message": "Review the draft and confirm explicitly before it is saved.",
        }
    )
    return pending_report


async def _stream_live_responses(
    websocket: WebSocket,
    session: Any,
    db: Session,
    job_id: str,
    pending: list[dict[str, Any] | None],
    workflow: dict[str, Any] | None = None,
    conversation_id: str | None = None,
    started_at: float | None = None,
    session_stopped: asyncio.Event | None = None,
) -> None:
    workflow = workflow if workflow is not None else new_workflow_state()
    log_started_at = started_at if started_at is not None else time.perf_counter()
    output_turn_text = ""
    last_user_text = ""
    turn_user_text = ""
    suppress_output_turn = False
    correction_count = 0
    visit_hint_sent = False
    try:
        while True:
            _log_voice_startup(
                "gemini_receive_loop_started",
                conversation_id or "unknown",
                job_id,
                log_started_at,
            )
            visit_intent_detected = False
            async for response in session.receive():
                _log_voice_startup(
                    "gemini_response_received",
                    conversation_id or "unknown",
                    job_id,
                    log_started_at,
                    has_server_content=bool(response.server_content),
                    has_tool_call=bool(response.tool_call),
                )
                content = response.server_content
                if content is not None:
                    for kind, transcription in (
                        ("input", content.input_transcription or content.interim_input_transcription),
                        ("output", content.output_transcription),
                    ):
                        if transcription and transcription.text:
                            if kind == "input":
                                last_user_text = f"{last_user_text} {transcription.text}".strip()[-500:]
                                turn_user_text = f"{turn_user_text} {transcription.text}".strip()[-500:]
                                turn_intent = detect_voice_intent(transcription.text)
                                apply_intent_to_workflow(workflow, turn_intent)
                                if turn_intent.get("visit_reporting"):
                                    visit_intent_detected = True
                                if conversation_id:
                                    persist_conversation_safely(
                                        db,
                                        conversation_id,
                                        job_id,
                                        log_started_at,
                                        lambda: append_message(
                                            db,
                                            conversation_id,
                                            job_id,
                                            DEMO_TECHNICIAN["id"],
                                            kind,
                                            transcription.text,
                                        ),
                                    )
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
                    _log_voice_startup(
                        "gemini_tool_call_received",
                        conversation_id or "unknown",
                        job_id,
                        log_started_at,
                        tool_calls=[c.name for c in response.tool_call.function_calls or []],
                    )
                    for call in response.tool_call.function_calls or []:
                        result = await _handle_function_call(
                            websocket, session, db, job_id, call, pending[0], workflow, conversation_id
                        )
                        if conversation_id:
                            persist_conversation_safely(
                                db,
                                conversation_id,
                                job_id,
                                log_started_at,
                                lambda: append_tool_result(
                                    db,
                                    conversation_id,
                                    job_id,
                                    DEMO_TECHNICIAN["id"],
                                    call.name,
                                    result if isinstance(result, dict) else {"result": result},
                                ),
                            )
                        is_staged = (
                            isinstance(result, dict)
                            and result.get("kind") in ("visit", "job_status", "purchase_request", "revisit")
                            and "confirmation_id" in result
                        )
                        if is_staged:
                            pending[0] = result
                            if conversation_id:
                                persist_conversation_safely(
                                    db,
                                    conversation_id,
                                    job_id,
                                    log_started_at,
                                    lambda: save_context(
                                        db,
                                        conversation_id,
                                        job_id,
                                        DEMO_TECHNICIAN["id"],
                                        workflow_state=workflow,
                                        pending_confirmation=result,
                                    ),
                                )
                        # Always answer Gemini, including staged mutations. The
                        # browser confirmation and the model's tool response are
                        # separate steps; only the browser confirmation can save.
                        _log_voice_startup(
                            "gemini_tool_response_sending",
                            conversation_id or "unknown",
                            job_id,
                            log_started_at,
                            tool_name=call.name,
                        )
                        await session.send_tool_response(
                            function_responses=[
                                types.FunctionResponse(
                                    id=call.id,
                                    name=call.name,
                                    response=(
                                        staged_tool_response(result)
                                        if is_staged
                                        else (result or {})
                                    ),
                                )
                            ]
                        )
                if content is not None and content.turn_complete:
                    if (
                        workflow.get("diagnosis_plan_shown")
                        and workflow.get("stage") == "DIAGNOSIS_IN_PROGRESS"
                    ):
                        record_diagnosis_answer(workflow, turn_user_text)
                    
                    if (
                        visit_intent_detected
                        and not visit_hint_sent
                        and pending[0] is None
                        and not workflow.get("awaiting_confirmation")
                    ):
                        visit_hint_sent = True
                        await session.send_client_content(
                            turns=types.Content(
                                role="user",
                                parts=[
                                    types.Part(
                                        text=(
                                            "The technician described work already performed. "
                                            "Acknowledge the outcome naturally first, then call "
                                            "record_visit with every field already stated in the "
                                            "conversation. Ask only for missing mandatory fields. "
                                            "Never save the report without explicit confirmation."
                                        )
                                    )
                                ],
                            ),
                            turn_complete=True,
                        )
                    
                    if suppress_output_turn:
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
                    
                    turn_user_text = ""
                    _log_voice_startup(
                        "gemini_turn_completed",
                        conversation_id or "unknown",
                        job_id,
                        log_started_at,
                    )
    except (ConnectionClosed, APIError) as error:
        error_code = getattr(error, "code", None)
        is_upstream_close = (
            isinstance(error, APIError)
            and isinstance(error_code, int)
            and 1000 <= error_code <= 4999
            and getattr(error, "status", None) is None
        )
        _log_voice_exception(
            "gemini_upstream_closed" if is_upstream_close or isinstance(error, ConnectionClosed) else "gemini_receive_failed",
            error,
            conversation_id or "unknown",
            job_id,
            log_started_at,
        )
        raise
    finally:
        if session_stopped:
            session_stopped.set()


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

    workflow = new_workflow_state()
    conversation_id = correlation_id
    restore_summary = ""
    pending: list[dict[str, Any] | None] = [None]
    response_task: asyncio.Task[None] | None = None
    browser_receive_task: asyncio.Task[dict[str, Any]] | None = None
    gemini_connect_initiated = False
    gemini_established = False
    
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

        # Restore app-level context from an earlier voice session.
        try:
            context, stale_pending = restore_context(
                db, conversation_id, job_id, DEMO_TECHNICIAN["id"]
            )
            if context and context.workflow_state:
                workflow.update(context.workflow_state)
            workflow["pending_review_required"] = bool(stale_pending)
            restore_summary = build_restore_summary(context, stale_pending, job_detail)
            db.commit()
        except Exception as error:
            db.rollback()
            context, stale_pending, restore_summary = None, None, ""
            workflow["pending_review_required"] = False
            _log_voice_exception(
                "conversation_restore_failed", error, correlation_id, job_id, started_at
            )

        # Reconnection loop for Gemini Live session resilience.
        for attempt in range(6):
            session_id_suffix = f"-{attempt}" if attempt > 0 else ""
            session_correlation_id = f"{correlation_id}{session_id_suffix}"
            timing_context_token = None
            
            if attempt > 0:
                _log_voice_startup("gemini_reconnect_attempt", correlation_id, job_id, started_at, attempt=attempt)
                try:
                    await websocket.send_json({
                        "type": "status", 
                        "status": "connecting", 
                        "message": "Reconnecting to Gemini Live..."
                    })
                except Exception:
                    return # Browser disconnected
                
                # Backoff before reconnecting
                await asyncio.sleep(min(5, attempt))
                
                # Refresh job detail and context before reconnecting
                try:
                    job_detail = get_job_detail(db, job_id)
                    context, stale_pending = restore_context(db, correlation_id, job_id, DEMO_TECHNICIAN["id"])
                    if context and context.workflow_state:
                        workflow.update(context.workflow_state)
                    restore_summary = build_restore_summary(context, stale_pending, job_detail)
                    db.commit()
                except Exception as error:
                    db.rollback()
                    _log_voice_exception("reconnect_context_refresh_failed", error, correlation_id, job_id, started_at)

            try:
                await ensure_voice_credentials_fresh(
                    runtime,
                    correlation_id,
                    job_id,
                    started_at,
                )
                
                gemini_connect_initiated = True
                connection_initiated_at = time.perf_counter()
                timing_context_token = _voice_connection_timing.set(
                    {
                        "session_id": session_correlation_id,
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
                    session_correlation_id,
                    job_id,
                    started_at,
                ) as session:
                    gemini_established = True
                    connected_at = time.perf_counter()
                    _log_voice_startup(
                        "gemini_connection_established",
                        session_correlation_id,
                        job_id,
                        started_at,
                        phase_ms=round((connected_at - connection_initiated_at) * 1000, 2),
                    )
                    
                    await websocket.send_json({"type": "status", "status": "connected"})
                    
                    job = job_detail["job"]
                    is_reconnect = attempt > 0
                    startup_context = (
                        "The technician opened voice reporting from this job's Details page. "
                        "The active job is already selected; do not ask for its ID. "
                        "Current persisted job: "
                        f"{json.dumps({key: job.get(key) for key in ('id', 'title', 'status', 'reportedIssue', 'appliance')}, ensure_ascii=True)}. "
                        + (
                            f"Earlier conversation context to restore: {restore_summary} "
                            if restore_summary
                            else ""
                        )
                    )
                    
                    if not is_reconnect:
                        startup_context += " Start by greeting the technician briefly and asking how you can help with this job."
                    else:
                        startup_context += (
                            " Continue the conversation naturally. A brief disconnect occurred, but you have the full context restored. "
                            "DO NOT introduce yourself, DO NOT greet the technician again, and DO NOT repeat the job summary. "
                            "Stay silent and wait for the technician's audio input."
                        )
                    
                    await session.send_client_content(
                        turns=types.Content(
                            role="user",
                            parts=[types.Part(text=startup_context)],
                        ),
                        # On reconnect, do NOT force a model response.
                        # Model will process this context and then respond to the next user turn.
                        turn_complete=(not is_reconnect),
                    )
                    
                    session_stopped = asyncio.Event()
                    response_task = asyncio.create_task(
                        _stream_live_responses(
                            websocket,
                            session,
                            db,
                            job_id,
                            pending,
                            workflow,
                            correlation_id,
                            started_at,
                            session_stopped=session_stopped,
                        )
                    )
                    
                    if browser_receive_task is None:
                        browser_receive_task = asyncio.create_task(websocket.receive())
                    
                    try:
                        while not session_stopped.is_set():
                            done, _ = await asyncio.wait(
                                {response_task, browser_receive_task},
                                return_when=asyncio.FIRST_COMPLETED,
                            )
                            
                            if response_task in done:
                                break
                            
                            if browser_receive_task in done:
                                active_receive_task = browser_receive_task
                                browser_receive_task = None
                                try:
                                    message = active_receive_task.result()
                                except WebSocketDisconnected:
                                    raise WebSocketDisconnect(code=1000)
                                
                                if message.get("type") == "websocket.disconnect":
                                    raise WebSocketDisconnect(code=int(message.get("code", 1000)))
                                
                                audio_data = message.get("bytes")
                                if audio_data is not None:
                                    # Audio Guard: do not send to closed upstream
                                    if not session_stopped.is_set():
                                        try:
                                            await session.send_realtime_input(
                                                audio=types.Blob(
                                                    data=audio_data,
                                                    mime_type="audio/pcm;rate=16000",
                                                )
                                            )
                                        except (ConnectionClosed, APIError):
                                            browser_receive_task = asyncio.create_task(websocket.receive())
                                            break
                                    
                                    browser_receive_task = asyncio.create_task(websocket.receive())
                                    continue

                                text = message.get("text")
                                if text:
                                    try:
                                        control = json.loads(text)
                                    except json.JSONDecodeError:
                                        control = {}
                                    
                                    if control.get("type") == "update_report" and pending[0] is not None:
                                        active = pending[0]
                                        if (
                                            active["kind"] == "visit"
                                            and control.get("confirmationId") == active["confirmation_id"]
                                        ):
                                            ok, edit_msg = apply_preview_edits(
                                                active, control.get("fields") or {}
                                            )
                                            if ok:
                                                persist_conversation_safely(
                                                    db,
                                                    correlation_id,
                                                    job_id,
                                                    started_at,
                                                    lambda: save_context(
                                                        db,
                                                        correlation_id,
                                                        job_id,
                                                        DEMO_TECHNICIAN["id"],
                                                        workflow_state=workflow,
                                                        pending_confirmation=active,
                                                    ),
                                                )
                                                await websocket.send_json(
                                                    {
                                                        "type": "report_updated",
                                                        "confirmationId": active["confirmation_id"],
                                                        "report": active["preview"],
                                                        "source": "MANUAL",
                                                    }
                                                )
                                            else:
                                                await websocket.send_json(
                                                    {"type": "error", "message": edit_msg}
                                                )
                                        else:
                                            await websocket.send_json(
                                                {
                                                    "type": "error",
                                                    "message": "No matching report preview to edit.",
                                                }
                                            )
                                        browser_receive_task = asyncio.create_task(websocket.receive())
                                        continue

                                    confirm_types = ("confirm_visit", "confirm_action", "confirm_purchase", "confirm_revisit")
                                    if control.get("type") in confirm_types and pending[0] is not None:
                                        active = pending[0]
                                        _log_voice_startup("confirmation_received", correlation_id, job_id, started_at, kind=active["kind"], approved=control.get("approved"))
                                        try:
                                            if active["kind"] == "visit" and control.get("type") != "confirm_purchase":
                                                result = confirm_pending_visit(
                                                    db,
                                                    job_id,
                                                    active,
                                                    str(control.get("confirmationId", "")),
                                                    control.get("approved") is True,
                                                )
                                            elif active["kind"] == "purchase_request":
                                                if control.get("confirmationId") != active["confirmation_id"]:
                                                    raise ValueError("Confirmation does not match the pending purchase request.")
                                                if control.get("approved") is True:
                                                    result = create_purchase_request_for_job(
                                                        db,
                                                        job_id,
                                                        active["part_sku"],
                                                        active["quantity"],
                                                        DEMO_TECHNICIAN["name"],
                                                    )
                                                else:
                                                    result = None
                                            elif active["kind"] == "revisit":
                                                if control.get("confirmationId") != active["confirmation_id"]:
                                                    raise ValueError("Confirmation does not match the pending revisit.")
                                                if control.get("approved") is True:
                                                    result = schedule_revisit(
                                                        db,
                                                        job_id,
                                                        ScheduleRevisitRequest(
                                                            slot_id=active["slot_id"],
                                                            technician_id=DEMO_TECHNICIAN["id"],
                                                            technician_name=DEMO_TECHNICIAN["name"],
                                                            notes=active.get("notes"),
                                                        ),
                                                    )
                                                else:
                                                    result = None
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
                                            persist_conversation_safely(
                                                db,
                                                correlation_id,
                                                job_id,
                                                started_at,
                                                lambda: save_context(
                                                    db,
                                                    correlation_id,
                                                    job_id,
                                                    DEMO_TECHNICIAN["id"],
                                                    workflow_state=workflow,
                                                    pending_confirmation=None,
                                                ),
                                            )
                                            if result is None:
                                                result = {"cancelled": True}
                                                workflow["awaiting_confirmation"] = False
                                                _log_voice_startup("confirmation_cancelled_sending", correlation_id, job_id, started_at)
                                                await websocket.send_json({"type": "confirmation_cancelled"})
                                            elif active["kind"] == "visit":
                                                workflow["awaiting_confirmation"] = False
                                                workflow["visit_recorded"] = True
                                                workflow["stage"] = "VISIT_RECORDED"
                                                detail = get_job_detail(db, job_id)
                                                _log_voice_startup("visit_recorded_sending", correlation_id, job_id, started_at)
                                                await websocket.send_json(
                                                    {
                                                        "type": "visit_recorded",
                                                        "visitReport": result["visitReport"],
                                                        "purchaseRequest": result["purchaseRequest"],
                                                        "jobDetail": detail,
                                                    }
                                                )
                                            elif active["kind"] == "job_status":
                                                workflow["stage"] = "JOB_COMPLETED"
                                                _log_voice_startup("job_status_updated_sending", correlation_id, job_id, started_at)
                                                await websocket.send_json({"type": "job_status_updated", **result})
                                            elif active["kind"] == "purchase_request":
                                                workflow["purchase_approval_pending"] = True
                                                workflow["stage"] = "PURCHASE_APPROVAL_PENDING"
                                                detail = get_job_detail(db, job_id)
                                                _log_voice_startup("purchase_recorded_sending", correlation_id, job_id, started_at)
                                                await websocket.send_json(
                                                    {
                                                        "type": "purchase_recorded",
                                                        "purchaseRequest": result["purchaseRequest"],
                                                        "duplicatePrevented": result["duplicatePrevented"],
                                                        "jobDetail": detail,
                                                    }
                                                )
                                            elif active["kind"] == "revisit":
                                                _log_voice_startup("revisit_recorded_sending", correlation_id, job_id, started_at)
                                                workflow["revisit_pending"] = False
                                                workflow["stage"] = "REVISIT_SCHEDULED"
                                                detail = get_job_detail(db, job_id)
                                                await websocket.send_json(
                                                    {
                                                        "type": "revisit_recorded",
                                                        "revisit": result,
                                                        "jobDetail": detail,
                                                    }
                                                )
                                            else:
                                                _log_voice_startup("unknown_kind_confirmation", correlation_id, job_id, started_at, kind=active["kind"])
                                                workflow["awaiting_confirmation"] = False
                                                await websocket.send_json({"type": "error", "message": "Unknown action type confirmed."})
                                        except Exception as error:
                                            result = _tool_error(error)
                                            await websocket.send_json({"type": "error", "message": result["error"]})

                                        # Tool Guard: do not send to closed upstream
                                        if not session_stopped.is_set():
                                            try:
                                                await session.send_tool_response(
                                                    function_responses=[
                                                        types.FunctionResponse(
                                                            id=active["call_id"],
                                                            name=active["call_name"],
                                                            response=result,
                                                        )
                                                    ]
                                                )
                                            except (ConnectionClosed, APIError):
                                                browser_receive_task = asyncio.create_task(websocket.receive())
                                                break
                                    
                                    browser_receive_task = asyncio.create_task(websocket.receive())
                                    continue
                        
                        if response_task.done() and not response_task.cancelled():
                            exc = response_task.exception()
                            if exc:
                                raise exc
                    finally:
                        await _cancel_and_await_task(response_task, "gemini_response", correlation_id, job_id, started_at, exception_already_reported=True)
                    
            except (ConnectionClosed, APIError, asyncio.TimeoutError) as error:
                error_code = getattr(error, "code", None)
                is_upstream_close = (
                    isinstance(error, (ConnectionClosed, APIError))
                    and (isinstance(error, ConnectionClosed) or (isinstance(error_code, int) and 1000 <= error_code <= 4999))
                )
                
                is_retryable = is_upstream_close or isinstance(error, asyncio.TimeoutError)
                # Don't retry if it looks like a fatal auth/perm error (unless it's a GoAway)
                if isinstance(error, APIError) and error_code in (401, 403) and "GoAway" not in str(error):
                    is_retryable = False
                
                _log_voice_exception("gemini_session_retryable_error" if is_retryable else "gemini_session_failed", error, correlation_id, job_id, started_at)
                
                if not is_retryable or attempt == 5:
                    raise
                continue
            finally:
                if timing_context_token is not None:
                    _voice_connection_timing.reset(timing_context_token)
                timing_context_token = None

        if browser_receive_task:
            await _cancel_and_await_task(browser_receive_task, "browser_receive", correlation_id, job_id, started_at)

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
        _log_voice_exception("voice_session_failed_fatal", error, correlation_id, job_id, started_at)
        try:
            await websocket.send_json(
                {
                    "type": "status",
                    "status": "error",
                    "message": "Gemini Live session ended unexpectedly.",
                }
            )
            await websocket.close(code=1011)
        except Exception:
            pass
    finally:
        persist_conversation_safely(
            db,
            correlation_id,
            job_id,
            started_at,
            lambda: save_context(
                db,
                conversation_id,
                job_id,
                DEMO_TECHNICIAN["id"],
                summary=f"Voice session ended at stage {workflow.get('stage', 'unknown')}.",
                workflow_state=workflow,
                pending_confirmation=pending[0],
            ),
        )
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
