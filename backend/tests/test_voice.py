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
from app.schemas import CreateVisitReportRequest, ScheduleRevisitRequest
from app.models import (
    AuditLog,
    ConversationContext,
    InventoryPart,
    Job,
    PurchaseRequest,
    VisitReport,
    RevisitSchedule,
)
from app.voice import (
    acknowledgement_for_outcome,
    InstrumentedVertexWebSocketConnection,
    SerializedCredentials,
    VoiceRuntime,
    _handle_function_call,
    _stream_live_responses,
    apply_intent_to_workflow,
    apply_preview_edits,
    can_check_stock,
    detect_voice_intent,
    new_workflow_state,
    persist_conversation_safely,
    record_diagnosis_answer,
    _cancel_and_await_task,
    assistant_requests_job_id,
    confirm_pending_visit,
    create_live_client,
    get_voice_runtime,
    live_config,
    voice_websocket,
)
from app.visit_service import update_job_status_for_technician
from app.revisit_service import schedule_revisit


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
            # Yield nothing but stay open until cancelled or finished
            await asyncio.Event().wait()
            yield None
        finally:
            self.receive_finished = True

    async def send_client_content(self, **kwargs):
        self.client_turns.append(kwargs)
    
    async def send_realtime_input(self, **kwargs):
        pass

    async def send_tool_response(self, **kwargs):
        pass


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
        # Give some time for the handler to enter the wait loop
        await asyncio.sleep(0.05)
        raise WebSocketDisconnect(code=1000)


class AsgiDisconnectWebSocket(DisconnectAfterGeminiStartsWebSocket):
    async def receive(self):
        await self.session.receive_started.wait()
        await asyncio.sleep(0.05)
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
        # Yield two turns in one iterator call
        for i in range(2):
            yield SimpleNamespace(
                server_content=SimpleNamespace(
                    input_transcription=SimpleNamespace(text=f"turn {i+1}"),
                    interim_input_transcription=None,
                    output_transcription=None,
                    model_turn=None,
                    turn_complete=True,
                ),
                tool_call=None,
            )
        # Then hang
        await asyncio.Event().wait()
        yield None


class JobIdQuestionSession:
    def __init__(self):
        self.calls = 0
        self.client_turns = []

    async def receive(self):
        self.calls += 1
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
        self.assertIn("connecting", statuses)
        self.assertIn("connected", statuses)
        self.assertEqual(client.aio.live.arguments["model"], "gemini-3.8-live")
        config = client.aio.live.arguments["config"]
        self.assertIn("JOB-VOICE-1", config.system_instruction)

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
        # Use a non-retryable error code (e.g. 403)
        client.aio.live.session = FailingSession(
            APIError(403, "Permission denied", None)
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
        self.assertTrue(any(m["status"] == "error" for m in messages))
        self.assertIn({"type": "closed", "code": 1011}, websocket.sent)
        self.assertTrue(client.aio.live.session.receive_finished)
        self.assertTrue(client.aio.live.session_exited_after_receive_finished)
        self.assertTrue(any("gemini_session_failed" in message for message in captured.output))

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
            # Handler is now in wait loop
            await asyncio.sleep(0.1)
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

    def test_live_reader_resumes_receive_after_each_completed_turn(self):
        websocket = FakeWebSocket()
        session = RepeatedTurnSession()

        async def run_reader():
            task = asyncio.create_task(
                _stream_live_responses(
                    websocket, session, self.db, "JOB-VOICE-1", [None]
                )
            )
            # wait for yields
            await asyncio.sleep(0.1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        asyncio.run(run_reader())
        transcriptions = [
            item["text"] for item in websocket.sent if item.get("type") == "transcription"
        ]
        self.assertEqual(transcriptions, ["turn 1", "turn 2"])

    def test_live_reader_suppresses_and_corrects_job_id_questions(self):
        websocket = FakeWebSocket()
        session = JobIdQuestionSession()

        async def run_reader():
            task = asyncio.create_task(
                _stream_live_responses(
                    websocket, session, self.db, "JOB-VOICE-1", [None]
                )
            )
            # wait for yield
            await asyncio.sleep(0.1)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        asyncio.run(run_reader())
        self.assertIn({"type": "audio_reset"}, websocket.sent)
        self.assertFalse(any(item.get("type") == "audio" for item in websocket.sent))

    def test_goaway_causes_reconnection(self):
        class ReconnectingFakeLive:
            def __init__(self, sessions):
                self.sessions = sessions
                self.attempt = 0
                self.exited_sessions = []
            def connect(self, **kwargs):
                s = self.sessions[self.attempt]
                self.attempt += 1
                return FakeLiveContext(self, s, kwargs)

        s1 = FailingSession(APIError(1000, "GoAway deadline exceeded", None))
        s2 = FakeSession()
        live = ReconnectingFakeLive([s1, s2])
        client = SimpleNamespace(aio=SimpleNamespace(live=live))
        runtime = self.make_runtime(client)
        websocket = BlockingWebSocket()

        async def run_test():
            handler = asyncio.create_task(
                voice_websocket(websocket, "JOB-VOICE-1", "technician", self.db, "reconnect-test", runtime=runtime)
            )
            # Wait for first session to start
            await s1.receive_started.wait()
            # Wait for setup context turn to be sent
            while not s1.client_turns:
                await asyncio.sleep(0.01)
            
            self.assertTrue(s1.client_turns[0]["turn_complete"], "Initial turn should be complete")

            # Wait for second session to start (after retry)
            await s2.receive_started.wait()
            while not s2.client_turns:
                await asyncio.sleep(0.01)

            self.assertFalse(s2.client_turns[0]["turn_complete"], "Reconnect turn should NOT be complete")
            
            # Check if status sent reconnecting
            reconnecting_msgs = [m for m in websocket.sent if m.get("message") == "Reconnecting to Gemini Live..."]
            self.assertGreaterEqual(len(reconnecting_msgs), 1)
            
            handler.cancel()
            try:
                await handler
            except asyncio.CancelledError:
                pass

        with patch("app.voice.create_live_client", return_value=client):
            asyncio.run(run_test())
        
        self.assertEqual(live.attempt, 2)

    def test_revisit_slots_tools_retrieve_and_schedule(self):
        self.add_part()
        self.add_visit()
        # Add purchase request to make it eligible
        self.db.add(PurchaseRequest(
            id="PR-VOICE-1",
            job_id="JOB-VOICE-1",
            visit_report_id="VISIT-VOICE-1",
            part_id="PART-1",
            part_sku="PART-1",
            part_name="LG compressor",
            required_quantity=3,
            available_quantity=1,
            shortage_quantity=2,
            unit_price_inr=5000,
            total_amount_inr=10000,
            status="APPROVED",
            decided_by_manager_id="mgr-01",
        ))
        self.db.commit()

        websocket = FakeWebSocket()
        session = FakeSession()
        
        # 1. Retrieve slots
        avail_call = SimpleNamespace(
            name="get_available_revisit_slots",
            id="avail-1",
            args={}
        )
        avail_result = asyncio.run(
            _handle_function_call(websocket, session, self.db, "JOB-VOICE-1", avail_call, None, conversation_id="test-conv")
        )
        self.assertTrue(avail_result["eligibility"]["eligible"])
        
        available_slots = [s for s in avail_result["slots"] if s["available"]]
        self.assertGreater(len(available_slots), 0)
        slot = available_slots[0]
        slot_id = slot["id"]

        # 2. Schedule slot (staged)
        sched_call = SimpleNamespace(
            name="schedule_revisit_slot",
            id="sched-1",
            args={"slot_id": slot_id, "notes": "Voice scheduled"}
        )
        staged = asyncio.run(
            _handle_function_call(websocket, session, self.db, "JOB-VOICE-1", sched_call, None, conversation_id="test-conv")
        )
        self.assertEqual(staged["kind"], "revisit")
        self.assertEqual(staged["slot_id"], slot_id)
        self.assertEqual(staged["window_label"], slot["windowLabel"])
        self.assertTrue(any(m.get("type") == "revisit_confirmation" for m in websocket.sent))

        # 3. Confirm through simulated browser message
        from app.revisit_service import get_existing_revisit
        self.assertIsNone(get_existing_revisit(self.db, "JOB-VOICE-1"))

        # Simulated finalization (mirroring the logic in voice_websocket)
        result = schedule_revisit(
            self.db,
            "JOB-VOICE-1",
            ScheduleRevisitRequest(
                slot_id=staged["slot_id"],
                technician_id="tech-01",
                technician_name="Rohan Verma",
                notes=staged.get("notes"),
            ),
        )
        self.assertEqual(result["status"], "CONFIRMED")
        self.assertEqual(self.db.get(Job, "JOB-VOICE-1").status, "REVISIT_SCHEDULED")

    def test_create_purchase_request_fails_if_no_visit_report(self):
        # 1. Setup job but NO visit report
        self.add_part()
        websocket = FakeWebSocket()
        session = FakeSession()
        
        call = SimpleNamespace(
            name="create_purchase_request",
            id="pr-1",
            args={"part_sku": "PART-1", "quantity": 1}
        )
        
        # 2. Call tool
        result = asyncio.run(
            _handle_function_call(websocket, session, self.db, "JOB-VOICE-1", call, None, conversation_id="test-conv")
        )
        
        # 3. Verify specific error returned to Gemini
        self.assertIn("error", result)
        self.assertIn("Record a visit report before requesting parts", result["error"])
        self.assertEqual(result["prerequisiteMissing"], "visit_report")

    def test_record_visit_staged_response(self):
        websocket = FakeWebSocket()
        session = FakeSession()
        
        from app.voice import staged_tool_response
        from app.schemas import CreateVisitReportRequest
        
        # Mock result for staged visit
        report = CreateVisitReportRequest(
            technician_id="tech-01",
            technician_name="Rohan Verma",
            visit_date_time_iso="2026-12-06T10:00:00Z",
            work_performed="Testing",
            observations="Observed",
            diagnosis="Diagnosis",
            outcome="INCOMPLETE"
        )
        
        result = {
            "kind": "visit",
            "confirmation_id": "conf-123",
            "report": report
        }
        
        response = staged_tool_response(result)
        
        self.assertTrue(response["staged"])
        self.assertFalse(response["saved"])
        self.assertEqual(response["outcome"], "INCOMPLETE")
        self.assertIn("Wait for their explicit confirmation", response["message"])

    def test_intent_detection_mixed_hindi_english(self):
        hindi_text = "kaam ho gaya, marks as complete"
        intent = detect_voice_intent(hindi_text)
        self.assertTrue(intent["visit_reporting"])
        
        mixed_text = "I suspect parts ki kami hai" # Mixed
        intent_mixed = detect_voice_intent(mixed_text)
        self.assertTrue(intent_mixed["diagnosis"])

    def test_reset_conversation_state_tool(self):
        websocket = FakeWebSocket()
        session = FakeSession()
        workflow = {"some": "state", "diagnosis_plan_shown": True}
        
        call = SimpleNamespace(
            name="reset_conversation_state",
            id="reset-1",
            args={}
        )
        
        result = asyncio.run(
            _handle_function_call(
                websocket, session, self.db, "JOB-VOICE-1", call, None, 
                workflow=workflow, conversation_id="test-conv"
            )
        )
        
        self.assertTrue(result["success"])
        self.assertFalse(workflow.get("diagnosis_plan_shown"))
        self.assertEqual(workflow["stage"], "DIAGNOSIS_IN_PROGRESS")

    def test_intent_detection_regional_languages(self):
        # Gujarati: Work done
        guj_text = "kaam thai gayu"
        intent_guj = detect_voice_intent(guj_text)
        self.assertTrue(intent_guj["visit_reporting"])

        # Tamil: Not working
        tam_text = "velai seiyala"
        intent_tam = detect_voice_intent(tam_text)
        self.assertTrue(intent_tam["diagnosis"])

        # Telugu: Stock check
        tel_text = "stock unda?"
        intent_tel = detect_voice_intent(tel_text)
        self.assertTrue(intent_tel["inventory"])
        self.assertTrue(intent_tel["explicit_inventory_request"])

        # Kannada: Revisit
        kan_text = "matte"
        intent_kan = detect_voice_intent(kan_text)
        self.assertTrue(intent_kan["revisit"])
