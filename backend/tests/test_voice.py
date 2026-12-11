import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, WebSocketDisconnect
from google.genai.errors import APIError
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.main import lifespan
from app.models import AuditLog, InventoryPart, Job, PurchaseRequest, VisitReport
from app.voice import (
    InstrumentedVertexWebSocketConnection,
    SerializedCredentials,
    VoiceRuntime,
    _handle_function_call,
    _stream_live_responses,
    _cancel_and_await_task,
    assistant_requests_job_id,
    confirm_pending_visit,
    create_live_client,
    get_voice_runtime,
    live_config,
    voice_websocket,
)
from app.visit_service import update_job_status_for_technician


class FakeWebSocket:
    def __init__(self):
        self.sent = []

    async def accept(self):
        self.sent.append({"type": "accepted"})

    async def send_json(self, value):
        self.sent.append(value)

    async def receive(self):
        raise WebSocketDisconnect(code=1000)

    async def close(self, code=1000):
        self.sent.append({"type": "closed", "code": code})


class FakeSession:
    def __init__(self):
        self.client_turns = []
        self.receive_started = asyncio.Event()
        self.receive_finished = False
        self.receive_task = None

    async def receive(self):
        self.receive_started.set()
        self.receive_task = asyncio.current_task()
        try:
            await asyncio.Event().wait()
            yield None
        finally:
            self.receive_finished = True

    async def send_client_content(self, **kwargs):
        self.client_turns.append(kwargs)


class FailingSession(FakeSession):
    def __init__(self, error):
        super().__init__()
        self.error = error

    async def receive(self):
        self.receive_started.set()
        self.receive_task = asyncio.current_task()
        try:
            raise self.error
            yield None
        finally:
            self.receive_finished = True


class DisconnectAfterGeminiStartsWebSocket(FakeWebSocket):
    def __init__(self, session):
        super().__init__()
        self.session = session

    async def receive(self):
        await self.session.receive_started.wait()
        raise WebSocketDisconnect(code=1000)


class AsgiDisconnectWebSocket(DisconnectAfterGeminiStartsWebSocket):
    async def receive(self):
        await self.session.receive_started.wait()
        return {"type": "websocket.disconnect", "code": 1000, "reason": ""}


class BlockingWebSocket(FakeWebSocket):
    async def receive(self):
        self.receive_task = asyncio.current_task()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            self.receive_cancelled = True
            raise

    receive_cancelled = False


class RepeatedTurnSession:
    def __init__(self):
        self.calls = 0

    async def receive(self):
        self.calls += 1
        if self.calls <= 2:
            yield SimpleNamespace(
                server_content=SimpleNamespace(
                    input_transcription=SimpleNamespace(text=f"turn {self.calls}"),
                    interim_input_transcription=None,
                    output_transcription=None,
                    model_turn=None,
                    turn_complete=True,
                ),
                tool_call=None,
            )
        else:
            await asyncio.Event().wait()
            yield None


class JobIdQuestionSession:
    def __init__(self):
        self.calls = 0
        self.client_turns = []

    async def receive(self):
        self.calls += 1
        if self.calls == 1:
            yield SimpleNamespace(
                server_content=SimpleNamespace(
                    input_transcription=SimpleNamespace(text="What is the status?"),
                    interim_input_transcription=None,
                    output_transcription=SimpleNamespace(text="Please provide the job ID."),
                    model_turn=SimpleNamespace(
                        parts=[
                            SimpleNamespace(
                                inline_data=SimpleNamespace(
                                    data=b"\x00\x00",
                                    mime_type="audio/pcm;rate=24000",
                                )
                            )
                        ]
                    ),
                    turn_complete=True,
                ),
                tool_call=None,
            )
            return
        await asyncio.Event().wait()
        yield None

    async def send_client_content(self, **kwargs):
        self.client_turns.append(kwargs)


class FakeLive:
    def __init__(self):
        self.session = FakeSession()
        self.arguments = None
        self.session_exited_after_receive_finished = False
        self.exit_error = None

    def connect(self, **kwargs):
        self.arguments = kwargs
        return self

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        self.session_exited_after_receive_finished = self.session.receive_finished
        if self.exit_error is not None:
            raise self.exit_error
        return False


class FakeClient:
    def __init__(self):
        self.aio = SimpleNamespace(live=FakeLive())


class FakeCredentials:
    def __init__(self, token="ready-token", expired=False):
        self.token = token
        self.expired = expired
        self.refresh_calls = 0

    def refresh(self, _request):
        self.refresh_calls += 1
        self.token = "refreshed-token"
        self.expired = False


class FakeLiveContext:
    def __init__(self, owner, session, arguments):
        self.owner = owner
        self.session = session
        self.arguments = arguments

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        self.owner.exited_sessions.append(self.session)
        return False


class ConcurrentFakeLive:
    def __init__(self, sessions):
        self.sessions = list(sessions)
        self.arguments = []
        self.exited_sessions = []

    def connect(self, **kwargs):
        session = self.sessions[len(self.arguments)]
        self.arguments.append(kwargs)
        return FakeLiveContext(self, session, kwargs)


class ManagedFakeAsyncClient:
    def __init__(self, should_fail=False):
        self.close_calls = 0
        self.should_fail = should_fail

    async def aclose(self):
        self.close_calls += 1
        if self.should_fail:
            raise RuntimeError("async close failed")


class ManagedFakeClient:
    def __init__(self, async_close_fails=False):
        self.aio = ManagedFakeAsyncClient(async_close_fails)
        self.close_calls = 0

    def close(self):
        self.close_calls += 1


class VoiceTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        self.engine = engine
        Base.metadata.create_all(bind=self.engine)
        self.session_factory = sessionmaker(bind=self.engine)
        self.db = self.session_factory()
        self.db.add(
            Job(
                id="JOB-VOICE-1",
                title="Refrigerator repair",
                reported_issue="Not cooling",
                status="ASSIGNED",
                priority="STANDARD",
                appliance={"category": "REFRIGERATOR", "brand": "LG", "modelNumber": "X1", "capacityLabel": "300L", "warrantyStatus": "IN_WARRANTY"},
                customer={"id": "C-1", "name": "Customer", "phone": "9000000000", "locality": "East", "city": "Bengaluru", "addressLine": "Road", "preferredWindow": "Today"},
                assigned_technician={"id": "tech-01", "name": "Rohan Verma", "zone": "East", "languages": ["Hindi", "English"]},
                scheduled_slot="Today",
                sla_deadline_iso="2026-12-06T18:00:00+05:30",
                updated_at_iso="2026-12-06T08:00:00+05:30",
            )
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()

    def make_runtime(self, client):
        return VoiceRuntime(
            client=client,
            credentials=FakeCredentials(),
            credential_lock=asyncio.Lock(),
            worker_id="test-worker",
            client_initialization_ms=2.0,
            credential_discovery_ms=3.0,
            startup_token_refresh_ms=0.0,
        )

    def test_client_factory_installs_instrumented_websocket_connection(self):
        credentials = FakeCredentials()
        client = object()

        with patch("app.voice.genai.Client", return_value=client) as client_factory:
            result = create_live_client(credentials)

        options = client_factory.call_args.kwargs["http_options"]
        self.assertIs(result, client)
        self.assertIs(client_factory.call_args.kwargs["credentials"], credentials)
        self.assertIs(
            options.async_client_args["create_connection"],
            InstrumentedVertexWebSocketConnection,
        )

    def add_part(self):
        part = InventoryPart(
            id="PART-1",
            sku="PART-1",
            name="LG compressor",
            category="REFRIGERATOR",
            compatible_brands=["LG"],
            compatible_models=["X1"],
            available_quantity=1,
            min_stock_threshold=2,
            unit_price_inr=5000,
            warehouse_location="Bengaluru",
            supplier={"id": "SUP-1", "name": "Supplier", "contactPhone": "", "leadTimeDays": 2, "quotePrefix": "QT"},
        )
        self.db.add(part)
        self.db.commit()
        return part

    def add_visit(self, part_sku="PART-1"):
        visit = VisitReport(
            id="VISIT-VOICE-1",
            job_id="JOB-VOICE-1",
            technician_id="tech-01",
            technician_name="Rohan Verma",
            visit_date_time_iso="2026-12-06T10:00:00Z",
            outcome="INCOMPLETE",
            work_performed="Inspected the cooling system.",
            observations="Compressor does not start.",
            diagnosis="Compressor failure confirmed.",
            incomplete_reason="Part required.",
            required_part_sku=part_sku,
            required_part_name="LG compressor",
            required_quantity=3,
        )
        self.db.add(visit)
        self.db.commit()
        return visit

    def test_websocket_connects_one_live_session_for_assigned_technician(self):
        websocket = FakeWebSocket()
        client = FakeClient()
        with patch("app.voice.create_live_client", return_value=client):
            asyncio.run(
                voice_websocket(
                    websocket,
                    "JOB-VOICE-1",
                    "technician",
                    self.db,
                    "test-session-1",
                    runtime=self.make_runtime(client),
                )
            )

        statuses = [item.get("status") for item in websocket.sent if item.get("type") == "status"]
        self.assertEqual(statuses, ["connecting", "connected"])
        self.assertEqual(client.aio.live.arguments["model"], "gemini-3.8-live")
        config = client.aio.live.arguments["config"]
        self.assertEqual(config.response_modalities, ["AUDIO"])
        self.assertIn("JOB-VOICE-1", config.system_instruction)
        self.assertIn("Never ask the technician to provide or repeat it", config.system_instruction)
        session = client.aio.live.session
        self.assertEqual(len(session.client_turns), 1)
        startup_text = session.client_turns[0]["turns"].parts[0].text
        self.assertIn("JOB-VOICE-1", startup_text)
        self.assertIn("do not ask for its ID", startup_text)

    def test_browser_disconnect_cancels_gemini_reader_before_live_context_exits(self):
        client = FakeClient()
        websocket = DisconnectAfterGeminiStartsWebSocket(client.aio.live.session)
        with self.assertLogs("uvicorn.error", level="INFO") as captured:
            with patch("app.voice.create_live_client", return_value=client):
                asyncio.run(
                    voice_websocket(
                        websocket,
                        "JOB-VOICE-1",
                        "technician",
                        self.db,
                        "disconnect-session",
                        runtime=self.make_runtime(client),
                    )
                )

        self.assertTrue(client.aio.live.session.receive_finished)
        self.assertTrue(client.aio.live.session.receive_task.done())
        self.assertTrue(client.aio.live.session_exited_after_receive_finished)
        self.assertTrue(any('"event": "browser_disconnected"' in message for message in captured.output))

    def test_asgi_disconnect_message_is_treated_as_normal_browser_disconnect(self):
        client = FakeClient()
        websocket = AsgiDisconnectWebSocket(client.aio.live.session)

        with self.assertLogs("uvicorn.error", level="INFO") as captured:
            with patch("app.voice.create_live_client", return_value=client):
                asyncio.run(
                    voice_websocket(
                        websocket,
                        "JOB-VOICE-1",
                        "technician",
                        self.db,
                        "asgi-disconnect-session",
                        runtime=self.make_runtime(client),
                    )
                )

        self.assertTrue(client.aio.live.session.receive_finished)
        self.assertTrue(client.aio.live.session_exited_after_receive_finished)
        self.assertTrue(
            any('"event": "browser_disconnected"' in message and '"close_code": 1000' in message
                for message in captured.output)
        )
        self.assertFalse(any(item.get("status") == "error" for item in websocket.sent))

    def test_live_context_cleanup_failure_does_not_mask_browser_disconnect(self):
        client = FakeClient()
        client.aio.live.exit_error = RuntimeError("Live socket close failed")
        websocket = DisconnectAfterGeminiStartsWebSocket(client.aio.live.session)

        with self.assertLogs("uvicorn.error", level="INFO") as captured:
            with patch("app.voice.create_live_client", return_value=client):
                asyncio.run(
                    voice_websocket(
                        websocket,
                        "JOB-VOICE-1",
                        "technician",
                        self.db,
                        "cleanup-error-session",
                        runtime=self.make_runtime(client),
                    )
                )

        self.assertTrue(client.aio.live.session_exited_after_receive_finished)
        self.assertTrue(any('"event": "browser_disconnected"' in message for message in captured.output))
        self.assertTrue(any('"event": "gemini_context_cleanup_failed"' in message for message in captured.output))
        self.assertFalse(any(item.get("status") == "error" for item in websocket.sent))

    def test_gemini_response_failure_is_reported_while_browser_is_connected(self):
        client = FakeClient()
        client.aio.live.session = FailingSession(
            APIError(1000, "Authorization: Bearer secret-token", None)
        )
        websocket = BlockingWebSocket()

        with self.assertLogs("uvicorn.error", level="ERROR") as captured:
            with patch("app.voice.create_live_client", return_value=client):
                asyncio.run(
                    voice_websocket(
                        websocket,
                        "JOB-VOICE-1",
                        "technician",
                        self.db,
                        "upstream-session",
                        runtime=self.make_runtime(client),
                    )
                )

        messages = [item for item in websocket.sent if item.get("type") == "status"]
        self.assertEqual(messages[-1]["status"], "error")
        self.assertIn("Gemini Live session ended unexpectedly", messages[-1]["message"])
        self.assertIn({"type": "closed", "code": 1011}, websocket.sent)
        self.assertTrue(client.aio.live.session.receive_finished)
        self.assertTrue(client.aio.live.session_exited_after_receive_finished)
        self.assertTrue(any("gemini_upstream_closed" in message for message in captured.output))
        self.assertTrue(any("upstream-session" in message for message in captured.output))
        self.assertTrue(any('"sdk_code": 1000' in message for message in captured.output))
        self.assertFalse(any("secret-token" in message for message in captured.output))

    def test_cleanup_awaits_already_completed_task(self):
        async def run_cleanup():
            async def completed_work():
                return "complete"

            task = asyncio.create_task(completed_work())
            await task
            await _cancel_and_await_task(
                task,
                "completed-test-task",
                "completed-session",
                "JOB-VOICE-1",
                asyncio.get_running_loop().time(),
            )
            self.assertTrue(task.done())
            self.assertEqual(task.result(), "complete")

        asyncio.run(run_cleanup())

    def test_server_cancellation_cleans_up_both_tasks_before_live_context_exit(self):
        client = FakeClient()
        websocket = BlockingWebSocket()

        async def run_cancelled_session():
            handler = asyncio.create_task(
                voice_websocket(
                    websocket,
                    "JOB-VOICE-1",
                    "technician",
                    self.db,
                    "cancelled-session",
                    runtime=self.make_runtime(client),
                )
            )
            await client.aio.live.session.receive_started.wait()
            await asyncio.sleep(0)
            handler.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await handler

        with patch("app.voice.create_live_client", return_value=client):
            asyncio.run(run_cancelled_session())

        self.assertTrue(client.aio.live.session.receive_finished)
        self.assertTrue(client.aio.live.session.receive_task.done())
        self.assertTrue(websocket.receive_cancelled)
        self.assertTrue(websocket.receive_task.done())
        self.assertTrue(client.aio.live.session_exited_after_receive_finished)

    def test_websocket_rejects_job_assigned_to_another_technician(self):
        job = self.db.get(Job, "JOB-VOICE-1")
        job.assigned_technician = {"id": "tech-02", "name": "Other Technician"}
        self.db.commit()
        websocket = FakeWebSocket()
        client = FakeClient()

        with patch("app.voice.create_live_client", return_value=client):
            asyncio.run(
                voice_websocket(
                    websocket,
                    "JOB-VOICE-1",
                    "technician",
                    self.db,
                    "test-session-2",
                    runtime=self.make_runtime(client),
                )
            )

        self.assertIn({"type": "closed", "code": 4403}, websocket.sent)
        self.assertIsNone(client.aio.live.arguments)

    def test_voice_websocket_reports_unavailable_when_runtime_missing(self):
        websocket = FakeWebSocket()

        asyncio.run(
            voice_websocket(
                websocket,
                "JOB-VOICE-1",
                "technician",
                self.db,
                "missing-runtime",
                runtime=None,
            )
        )

        self.assertIn({"type": "closed", "code": 1013}, websocket.sent)
        self.assertTrue(
            any(
                item.get("type") == "status"
                and item.get("status") == "error"
                and "unavailable" in item.get("message", "")
                for item in websocket.sent
            )
        )

    def test_get_job_tool_returns_persisted_job_and_rejects_other_job(self):
        websocket = FakeWebSocket()
        session = FakeSession()
        call = SimpleNamespace(name="get_job", id="get-1", args={"job_id": "JOB-VOICE-1"})
        result = asyncio.run(
            _handle_function_call(websocket, session, self.db, "JOB-VOICE-1", call, None)
        )
        self.assertEqual(result["job"]["id"], "JOB-VOICE-1")

        call.args = {"job_id": "JOB-OTHER"}
        result = asyncio.run(
            _handle_function_call(websocket, session, self.db, "JOB-VOICE-1", call, None)
        )
        self.assertIn("error", result)

    def test_live_config_registers_only_seven_contextual_tools(self):
        declarations = live_config("JOB-VOICE-1", {"id": "JOB-VOICE-1"}).tools[0].function_declarations
        names = {declaration.name for declaration in declarations}
        self.assertEqual(
            names,
            {
                "get_job",
                "update_job_status",
                "record_visit",
                "check_stock",
                "create_purchase_request",
                "get_workflow_status",
                "search_inventory",
            },
        )
        for declaration in declarations:
            self.assertNotIn("job_id", declaration.parameters.properties)
            self.assertNotIn("job_id", declaration.parameters.required or [])

    def test_job_id_request_guard_matches_only_identifier_requests(self):
        self.assertTrue(assistant_requests_job_id("What is the job ID?"))
        self.assertTrue(assistant_requests_job_id("Please provide the job number."))
        self.assertFalse(assistant_requests_job_id("I have the job details open."))

    def test_check_stock_reports_persisted_availability_and_audits(self):
        self.add_part()
        call = SimpleNamespace(
            name="check_stock",
            id="stock-1",
            args={"part_sku": "PART-1", "quantity": 3},
        )
        result = asyncio.run(
            _handle_function_call(
                FakeWebSocket(), FakeSession(), self.db, "JOB-VOICE-1", call, None
            )
        )
        self.assertTrue(result["success"])
        self.assertEqual(result["stock"]["shortageQuantity"], 2)
        audit = self.db.scalar(select(AuditLog).where(AuditLog.action == "check_stock"))
        self.assertEqual(audit.channel, "VOICE_AGENT")

    def test_create_purchase_request_stays_pending_and_cannot_be_approved_by_voice(self):
        self.add_part()
        self.add_visit()
        call = SimpleNamespace(
            name="create_purchase_request",
            id="purchase-1",
            args={"part_sku": "PART-1", "quantity": 3},
        )
        result = asyncio.run(
            _handle_function_call(
                FakeWebSocket(), FakeSession(), self.db, "JOB-VOICE-1", call, None
            )
        )
        request = self.db.get(PurchaseRequest, result["purchaseRequest"]["id"])
        job = self.db.get(Job, "JOB-VOICE-1")
        self.assertEqual(request.status, "PENDING_APPROVAL")
        self.assertEqual(job.status, "AWAITING_APPROVAL")
        names = {
            declaration.name
            for declaration in live_config("JOB-VOICE-1", {"id": "JOB-VOICE-1"}).tools[0].function_declarations
        }
        self.assertNotIn("approve_purchase_request", names)
        self.assertNotIn("decide_purchase_request", names)

    def test_status_tool_rejects_invalid_transition_and_completion_without_evidence(self):
        invalid_call = SimpleNamespace(
            name="update_job_status",
            id="status-invalid",
            args={"status": "CANCELLED", "reason": "Customer cancelled"},
        )
        invalid = asyncio.run(
            _handle_function_call(
                FakeWebSocket(), FakeSession(), self.db, "JOB-VOICE-1", invalid_call, None
            )
        )
        self.assertIn("error", invalid)

        job = self.db.get(Job, "JOB-VOICE-1")
        job.status = "IN_PROGRESS"
        self.db.commit()
        with self.assertRaises(Exception):
            update_job_status_for_technician(
                self.db,
                "JOB-VOICE-1",
                "COMPLETED",
                "Repair is finished and tested.",
                "Rohan Verma",
            )

    def test_status_update_writes_voice_audit(self):
        job = self.db.get(Job, "JOB-VOICE-1")
        job.status = "ASSIGNED"
        self.db.commit()
        result = update_job_status_for_technician(
            self.db,
            "JOB-VOICE-1",
            "IN_PROGRESS",
            "Started diagnosis at customer site.",
            "Rohan Verma",
        )
        audit = self.db.scalar(
            select(AuditLog).where(AuditLog.action == "update_job_status")
        )
        self.assertEqual(result["status"], "IN_PROGRESS")
        self.assertEqual(audit.channel, "VOICE_AGENT")

    def test_live_reader_resumes_receive_after_each_completed_turn(self):
        websocket = FakeWebSocket()
        session = RepeatedTurnSession()

        async def run_reader():
            task = asyncio.create_task(
                _stream_live_responses(
                    websocket, session, self.db, "JOB-VOICE-1", [None]
                )
            )
            for _ in range(20):
                if session.calls >= 3:
                    break
                await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        asyncio.run(run_reader())
        transcriptions = [
            item["text"] for item in websocket.sent if item.get("type") == "transcription"
        ]
        self.assertEqual(transcriptions, ["turn 1", "turn 2"])
        self.assertGreaterEqual(session.calls, 3)

    def test_live_reader_suppresses_and_corrects_job_id_questions(self):
        websocket = FakeWebSocket()
        session = JobIdQuestionSession()

        async def run_reader():
            task = asyncio.create_task(
                _stream_live_responses(
                    websocket, session, self.db, "JOB-VOICE-1", [None]
                )
            )
            for _ in range(30):
                if session.client_turns:
                    break
                await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        asyncio.run(run_reader())
        self.assertIn({"type": "audio_reset"}, websocket.sent)
        self.assertFalse(any(item.get("type") == "audio" for item in websocket.sent))
        self.assertFalse(
            any(
                item.get("speaker") == "output" and "job ID" in item.get("text", "")
                for item in websocket.sent
            )
        )
        corrected_turn = session.client_turns[0]["turns"].parts[0].text
        self.assertIn("JOB-VOICE-1", corrected_turn)
        self.assertIn("What is the status?", corrected_turn)

    def test_record_visit_is_staged_then_saved_only_after_confirmation(self):
        websocket = FakeWebSocket()
        call = SimpleNamespace(
            name="record_visit",
            id="record-1",
            args={
                "job_id": "JOB-VOICE-1",
                "visit_date_time_iso": "2026-12-06T10:00:00Z",
                "work_performed": "Inspected the cooling system.",
                "observations": "Compressor does not start.",
                "diagnosis": "Compressor failure confirmed.",
                "outcome": "COMPLETED",
                "technician_id": "model-supplied-id",
            },
        )
        pending = asyncio.run(
            _handle_function_call(
                websocket, FakeSession(), self.db, "JOB-VOICE-1", call, None
            )
        )
        saved_before_confirmation = self.db.scalar(
            select(func.count()).select_from(VisitReport)
        )
        self.assertEqual(saved_before_confirmation, 0)
        self.assertEqual(pending["report"].technician_id, "tech-01")
        self.assertTrue(any(item.get("type") == "report_preview" for item in websocket.sent))

        with self.assertRaises(ValueError):
            confirm_pending_visit(self.db, "JOB-VOICE-1", pending, "wrong-id", True)
        self.assertEqual(
            self.db.scalar(select(func.count()).select_from(VisitReport)), 0
        )

        result = confirm_pending_visit(
            self.db, "JOB-VOICE-1", pending, pending["confirmation_id"], True
        )
        self.assertEqual(result["visitReport"]["technicianId"], "tech-01")
        self.assertEqual(result["visitReport"]["sourceChannel"], "VOICE_AGENT")
        audit = self.db.scalar(
            select(AuditLog).where(AuditLog.action == "record_visit")
        )
        self.assertEqual(audit.channel, "VOICE_AGENT")
        self.assertEqual(
            self.db.scalar(select(func.count()).select_from(VisitReport)), 1
        )

    def test_concurrent_websockets_share_runtime_client_but_keep_live_sessions_isolated(self):
        sessions = [FakeSession(), FakeSession()]
        live = ConcurrentFakeLive(sessions)
        client = SimpleNamespace(aio=SimpleNamespace(live=live))
        runtime = self.make_runtime(client)
        websockets = [
            DisconnectAfterGeminiStartsWebSocket(sessions[0]),
            DisconnectAfterGeminiStartsWebSocket(sessions[1]),
        ]

        async def run_sessions():
            await asyncio.gather(
                voice_websocket(
                    websockets[0],
                    "JOB-VOICE-1",
                    "technician",
                    self.session_factory(),
                    "parallel-session-1",
                    runtime=runtime,
                ),
                voice_websocket(
                    websockets[1],
                    "JOB-VOICE-1",
                    "technician",
                    self.session_factory(),
                    "parallel-session-2",
                    runtime=runtime,
                ),
            )

        asyncio.run(run_sessions())

        self.assertEqual(len(live.arguments), 2)
        self.assertIsNot(sessions[0], sessions[1])
        self.assertEqual(live.exited_sessions, sessions)
        self.assertTrue(all(session.receive_finished for session in sessions))
        for websocket in websockets:
            self.assertTrue(
                any(item.get("status") == "connected" for item in websocket.sent)
            )
            self.assertFalse(any(item.get("status") == "error" for item in websocket.sent))


class VoiceLifespanTests(unittest.TestCase):
    def run_lifespan(self, credentials, client):
        app = FastAPI()

        async def run():
            with patch(
                "app.main.google.auth.default",
                return_value=(credentials, "test-project"),
            ) as adc_default:
                with patch("app.main.create_live_client", return_value=client) as factory:
                    async with lifespan(app):
                        runtime = app.state.voice_runtime
                        self.assertIs(runtime.client, client)
                        self.assertIsInstance(runtime.credentials, SerializedCredentials)
                        self.assertIs(runtime.credentials.token, credentials.token)
                        self.assertIs(app.state.voice_runtime, runtime)
                    self.assertIsNone(app.state.voice_runtime)
                    return adc_default, factory

        return app, asyncio.run(run())

    def test_worker_lifespan_creates_one_shared_client_and_closes_async_and_sync(self):
        credentials = FakeCredentials()
        client = ManagedFakeClient()
        _app, (adc_default, factory) = self.run_lifespan(credentials, client)

        self.assertEqual(adc_default.call_count, 1)
        self.assertEqual(
            adc_default.call_args.kwargs["scopes"],
            ["https://www.googleapis.com/auth/cloud-platform"],
        )
        self.assertEqual(factory.call_count, 1)
        passed_credentials = factory.call_args.args[0]
        self.assertIsInstance(passed_credentials, SerializedCredentials)
        self.assertEqual(passed_credentials.token, credentials.token)
        self.assertEqual(credentials.refresh_calls, 0)
        self.assertEqual(client.aio.close_calls, 1)
        self.assertEqual(client.close_calls, 1)

    def test_worker_lifespan_refreshes_missing_token_but_not_valid_token(self):
        credentials = FakeCredentials(token=None)
        client = ManagedFakeClient()
        self.run_lifespan(credentials, client)

        self.assertEqual(credentials.refresh_calls, 1)

    def test_worker_lifespan_attempts_sync_close_after_async_close_failure(self):
        credentials = FakeCredentials()
        client = ManagedFakeClient(async_close_fails=True)
        app = FastAPI()

        async def run():
            with patch("app.main.google.auth.default", return_value=(credentials, "test-project")):
                with patch("app.main.create_live_client", return_value=client):
                    async with lifespan(app):
                        pass

        with self.assertRaisesRegex(RuntimeError, "async close failed"):
            asyncio.run(run())
        self.assertEqual(client.aio.close_calls, 1)
        self.assertEqual(client.close_calls, 1)
        self.assertIsNone(app.state.voice_runtime)

    def test_worker_lifespan_keeps_api_alive_when_client_creation_fails(self):
        credentials = FakeCredentials()
        app = FastAPI()

        async def run():
            with patch("app.main.google.auth.default", return_value=(credentials, "test-project")):
                with patch("app.main.create_live_client", side_effect=RuntimeError("init failed")):
                    async with lifespan(app):
                        self.assertIsNone(app.state.voice_runtime)

        asyncio.run(run())
        self.assertIsNone(getattr(app.state, "voice_runtime", None))

    def test_worker_lifespan_keeps_api_alive_when_adc_discovery_fails(self):
        app = FastAPI()

        async def run():
            with patch(
                "app.main.google.auth.default",
                side_effect=RuntimeError("no adc"),
            ):
                async with lifespan(app):
                    self.assertIsNone(app.state.voice_runtime)

        asyncio.run(run())
        self.assertIsNone(getattr(app.state, "voice_runtime", None))

    def test_websocket_runtime_dependency_returns_the_worker_shared_instance(self):
        runtime = VoiceRuntime(
            client=ManagedFakeClient(),
            credentials=FakeCredentials(),
            credential_lock=asyncio.Lock(),
            worker_id="worker-test",
            client_initialization_ms=1.0,
            credential_discovery_ms=2.0,
            startup_token_refresh_ms=0.0,
        )
        websocket = SimpleNamespace(
            app=SimpleNamespace(state=SimpleNamespace(voice_runtime=runtime))
        )

        self.assertIs(get_voice_runtime(websocket), runtime)

    def test_websocket_runtime_dependency_returns_none_when_uninitialized(self):
        websocket = SimpleNamespace(
            app=SimpleNamespace(state=SimpleNamespace(voice_runtime=None))
        )
        self.assertIsNone(get_voice_runtime(websocket))

    def test_serialized_credentials_serialize_concurrent_refresh(self):
        import threading
        import time as time_module

        class SlowCredentials(FakeCredentials):
            def __init__(self):
                super().__init__(token=None)
                self.active = 0
                self.max_active = 0
                self.guard = threading.Lock()

            def refresh(self, _request):
                with self.guard:
                    self.active += 1
                    self.max_active = max(self.max_active, self.active)
                time_module.sleep(0.02)
                with self.guard:
                    self.active -= 1
                super().refresh(_request)

        credentials = SlowCredentials()
        wrapped = SerializedCredentials(credentials)

        def refresh_once():
            wrapped.refresh(None)

        async def run_refreshes():
            await asyncio.gather(*[asyncio.to_thread(refresh_once) for _ in range(8)])

        asyncio.run(run_refreshes())

        self.assertEqual(credentials.refresh_calls, 8)
        self.assertEqual(credentials.max_active, 1)


if __name__ == "__main__":
    unittest.main()