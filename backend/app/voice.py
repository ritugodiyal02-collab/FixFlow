import asyncio
import base64
import json
import os
import re
import secrets
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from google import genai
from google.genai import types
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Job
from app.read_service import get_job_detail
from app.schemas import CreateVisitReportRequest
from app.validation import validate_visit_report_input
from app.visit_service import (
    check_stock_for_job,
    completion_blockers,
    create_purchase_request_for_job,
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


def assistant_requests_job_id(text: str) -> bool:
    normalized = " ".join(text.lower().split())
    mentions_identifier = re.search(r"\bjob\s*(?:id|number|identifier)\b", normalized)
    asks_for_value = re.search(
        r"\b(?:what|which|tell|provide|share|give|send|enter|confirm|need)\b",
        normalized,
    )
    return bool(mentions_identifier and asks_for_value)


def create_live_client() -> genai.Client:
    return genai.Client(
        vertexai=True,
        project=GOOGLE_CLOUD_PROJECT,
        location=GOOGLE_CLOUD_LOCATION,
    )


def live_config(job_id: str, job: dict[str, Any]) -> types.LiveConnectConfig:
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
            "required_part_sku": {"type": "STRING"},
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
                description="Check compatible inventory availability for a part and quantity on the current job. This is a read/check action and creates an audit record.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "part_sku": {"type": "STRING"},
                        "quantity": {"type": "INTEGER"},
                    },
                    "required": ["part_sku", "quantity"],
                },
            ),
            types.FunctionDeclaration(
                name="create_purchase_request",
                description="Create a pending manager-approval request for the shortage of a compatible part on the current job. Technicians cannot approve or reject requests.",
                parameters={
                    "type": "OBJECT",
                    "properties": {
                        "part_sku": {"type": "STRING"},
                        "quantity": {"type": "INTEGER"},
                    },
                    "required": ["part_sku", "quantity"],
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
            _check_assigned_job(db, connection_job_id)
            result = check_stock_for_job(
                db,
                connection_job_id,
                str(arguments.get("part_sku", "")),
                int(arguments.get("quantity", 0)),
                DEMO_TECHNICIAN["name"],
            )
            return {"success": True, "stock": result}
        except Exception as error:
            return _tool_error(error)

    if name == "create_purchase_request":
        try:
            _check_assigned_job(db, connection_job_id)
            result = create_purchase_request_for_job(
                db,
                connection_job_id,
                str(arguments.get("part_sku", "")),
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
) -> None:
    await websocket.accept()
    if demo_role.lower() != "technician":
        await websocket.send_json({"type": "status", "status": "error", "message": "Demo technician access required."})
        await websocket.close(code=4403)
        return
    try:
        _check_assigned_job(db, job_id)
    except Exception as error:
        await websocket.send_json({"type": "status", "status": "error", "message": str(error)})
        await websocket.close(code=4403 if isinstance(error, PermissionError) else 4404)
        return

    pending: list[dict[str, Any] | None] = [None]
    response_task: asyncio.Task[None] | None = None
    await websocket.send_json({"type": "status", "status": "connecting"})
    try:
        client = create_live_client()
        job_detail = get_job_detail(db, job_id)
        if job_detail is None:
            raise ValueError("Job not found.")
        async with client.aio.live.connect(
            model=LIVE_MODEL,
            config=live_config(job_id, job_detail["job"]),
        ) as session:
            await websocket.send_json({"type": "status", "status": "connected"})
            response_task = asyncio.create_task(
                _stream_live_responses(websocket, session, db, job_id, pending)
            )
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
            while True:
                message = await websocket.receive()
                audio_data = message.get("bytes")
                if audio_data is not None:
                    if pending[0] is None:
                        await session.send_realtime_input(
                            audio=types.Blob(
                                data=audio_data,
                                mime_type="audio/pcm;rate=16000",
                            )
                        )
                    continue

                text = message.get("text")
                if not text:
                    continue
                try:
                    control = json.loads(text)
                except json.JSONDecodeError:
                    continue
                if control.get("type") not in ("confirm_visit", "confirm_action") or pending[0] is None:
                    continue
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
    except WebSocketDisconnect:
        pass
    except Exception as error:
        try:
            await websocket.send_json(
                {"type": "status", "status": "error", "message": str(error)}
            )
        except Exception:
            pass
    finally:
        if response_task is not None:
            response_task.cancel()
            try:
                await response_task
            except asyncio.CancelledError:
                pass
        db.close()