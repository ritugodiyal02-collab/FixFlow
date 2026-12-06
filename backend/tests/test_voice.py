import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import WebSocketDisconnect
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import AuditLog, InventoryPart, Job, PurchaseRequest, VisitReport
from app.voice import (
    _handle_function_call,
    _stream_live_responses,
    assistant_requests_job_id,
    confirm_pending_visit,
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

    async def receive(self):
        await asyncio.Event().wait()
        yield None

    async def send_client_content(self, **kwargs):
        self.client_turns.append(kwargs)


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

    def connect(self, **kwargs):
        self.arguments = kwargs
        return self

    async def __aenter__(self):
        return self.session

    async def __aexit__(self, *_args):
        return False


class FakeClient:
    def __init__(self):
        self.aio = SimpleNamespace(live=FakeLive())


class VoiceTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=engine)
        self.db = sessionmaker(bind=engine)()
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
            asyncio.run(voice_websocket(websocket, "JOB-VOICE-1", "technician", self.db))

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

    def test_websocket_rejects_job_assigned_to_another_technician(self):
        job = self.db.get(Job, "JOB-VOICE-1")
        job.assigned_technician = {"id": "tech-02", "name": "Other Technician"}
        self.db.commit()
        websocket = FakeWebSocket()
        client = FakeClient()

        with patch("app.voice.create_live_client", return_value=client):
            asyncio.run(voice_websocket(websocket, "JOB-VOICE-1", "technician", self.db))

        self.assertIn({"type": "closed", "code": 4403}, websocket.sent)
        self.assertIsNone(client.aio.live.arguments)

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

    def test_live_config_registers_only_six_contextual_tools(self):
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


if __name__ == "__main__":
    unittest.main()