import unittest
from datetime import datetime, timezone

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.conversation_service import (
    append_message,
    append_tool_result,
    build_restore_summary,
    restore_context,
    save_context,
    to_json_compatible,
)
from app.database import Base
from app.schemas import CreateVisitReportRequest
from app.models import ConversationContext, Job


class ConversationContextTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(bind=self.engine)
        self.session_factory = sessionmaker(bind=self.engine)
        self.db = self.session_factory()
        self.db.add(
            Job(
                id="JOB-CONV-1",
                title="AC repair",
                reported_issue="Not cooling",
                status="IN_PROGRESS",
                priority="STANDARD",
                appliance={"category": "AC", "brand": "Voltas", "modelNumber": "183V"},
                customer={"id": "C-1", "name": "Synthetic"},
                assigned_technician={"id": "tech-01", "name": "Rohan Verma"},
                scheduled_slot="Today",
                sla_deadline_iso="2026-12-08T18:00:00+05:30",
                updated_at_iso="2026-12-07T10:00:00+05:30",
            )
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def save(self, **kwargs):
        defaults = dict(
            conversation_id="conv-1",
            job_id="JOB-CONV-1",
            technician_id="tech-01",
            summary="Technician described compressor failure.",
            workflow_state={"stage": "AWAITING_CONFIRMATION", "awaiting_confirmation": True},
            tool_results=[{"name": "check_stock", "result": {"shortageQuantity": 1}}],
        )
        defaults.update(kwargs)
        return save_context(self.db, **defaults)

    def make_report(self) -> CreateVisitReportRequest:
        return CreateVisitReportRequest(
            technicianId="tech-01",
            technicianName="Rohan Verma",
            visitDateTimeIso="2026-12-07T10:00:00Z",
            workPerformed="Replaced the compressor.",
            observations="Cooling restored.",
            diagnosis="Compressor replacement verified.",
            outcome="COMPLETED",
        )

    def test_pending_report_pydantic_model_is_json_serializable(self):
        report = self.make_report()
        pending = {
            "kind": "visit",
            "confirmation_id": "conf-1",
            "report": report,
            "preview": report.model_dump(by_alias=True),
        }

        save_context(
            self.db,
            "conv-pydantic",
            "JOB-CONV-1",
            "tech-01",
            pending_confirmation=pending,
        )
        self.db.commit()

        stored = self.db.scalar(
            select(ConversationContext).where(
                ConversationContext.conversation_id == "conv-pydantic"
            )
        )
        self.assertIsInstance(stored.pending_confirmation["report"], dict)
        self.assertEqual(
            stored.pending_confirmation["report"]["outcome"], "COMPLETED"
        )
        self.assertEqual(stored.pending_confirmation["confirmation_id"], "conf-1")

    def test_tool_results_with_pydantic_payload_are_json_serializable(self):
        report = self.make_report()
        append_tool_result(
            self.db,
            "conv-tool",
            "JOB-CONV-1",
            "tech-01",
            "record_visit",
            {"kind": "visit", "confirmation_id": "conf-2", "report": report},
        )
        self.db.commit()

        stored = self.db.scalar(
            select(ConversationContext).where(
                ConversationContext.conversation_id == "conv-tool"
            )
        )
        self.assertEqual(stored.tool_results[0]["result"]["report"]["outcome"], "COMPLETED")

    def test_to_json_compatible_handles_nested_values(self):
        value = to_json_compatible(
            {
                "report": self.make_report(),
                "items": [{"when": datetime(2026, 12, 7, tzinfo=timezone.utc)}],
                "flag": True,
            }
        )
        self.assertEqual(value["report"]["outcome"], "COMPLETED")
        self.assertIsInstance(value["items"][0]["when"], str)
        self.assertIs(value["flag"], True)

    def test_context_is_idempotent_by_conversation_id(self):
        first = self.save()
        second = self.save(summary="Updated summary.")
        self.db.commit()

        self.assertEqual(first.id, second.id)
        self.assertEqual(
            self.db.scalar(select(func.count()).select_from(ConversationContext)), 1
        )
        self.assertEqual(
            self.db.get(ConversationContext, first.id).summary, "Updated summary."
        )

    def test_messages_and_tool_results_are_appended(self):
        self.save()
        append_message(
            self.db, "conv-1", "JOB-CONV-1", "tech-01", "technician", "Compressor is faulty"
        )
        append_tool_result(
            self.db, "conv-1", "JOB-CONV-1", "tech-01", "get_workflow_status", {"ok": True}
        )
        self.db.commit()

        context = self.db.scalar(
            select(ConversationContext).where(ConversationContext.conversation_id == "conv-1")
        )
        self.assertEqual(context.messages[0]["speaker"], "technician")
        self.assertEqual(context.tool_results[-1]["name"], "get_workflow_status")

    def test_restore_clears_pending_confirmation_and_marks_it_for_review(self):
        pending = {
            "kind": "visit",
            "confirmation_id": "conf-1",
            "report": {"outcome": "INCOMPLETE"},
        }
        self.save(pending_confirmation=pending)
        self.db.commit()

        context, stale = restore_context(
            self.db, "conv-1", "JOB-CONV-1", "tech-01"
        )
        self.db.commit()

        self.assertIsNotNone(context)
        self.assertIsNone(context.pending_confirmation)
        self.assertTrue(stale["needs_review"])
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["confirmation_id"], "conf-1")

    def test_restore_falls_back_only_to_the_same_job_and_technician(self):
        save_context(
            self.db,
            "conv-other-job",
            "JOB-OTHER",
            "tech-01",
            summary="Different job",
        )
        save_context(
            self.db,
            "conv-other-tech",
            "JOB-CONV-1",
            "tech-02",
            summary="Different technician",
        )
        self.save()
        self.db.commit()

        context, _ = restore_context(
            self.db, "missing-conv", "JOB-CONV-1", "tech-01"
        )
        self.assertEqual(context.conversation_id, "conv-1")

    def test_restore_summary_contains_recent_messages(self):
        context = self.save(
            messages=[
                {"speaker": "input", "text": "Hello Gemini"},
                {"speaker": "output", "text": "Hello technician"},
            ]
        )
        self.db.commit()

        summary = build_restore_summary(context, None, None)
        self.assertIn("Recent dialogue turns", summary)
        self.assertIn("Technician: Hello Gemini", summary)
        self.assertIn("Assistant: Hello technician", summary)

    def test_restore_summary_contains_workflow_visits_tools_and_pending_review(self):
        pending = {"kind": "visit", "confirmation_id": "conf-1"}
        context = self.save(pending_confirmation=pending)
        self.db.commit()

        job_detail = {
            "job": {"id": "JOB-CONV-1", "status": "IN_PROGRESS", "priority": "STANDARD"},
            "visitReports": [{"id": "VR-1", "outcome": "INCOMPLETE"}],
            "purchaseRequests": [{"id": "PR-1", "status": "PENDING_APPROVAL"}],
            "revisit": None,
        }
        restored, stale = restore_context(
            self.db, "conv-1", "JOB-CONV-1", "tech-01"
        )
        summary = build_restore_summary(restored, stale, job_detail)

        self.assertIn("AWAITING_CONFIRMATION", summary)
        self.assertIn("VR-1", summary)
        self.assertIn("PR-1", summary)
        self.assertIn("check_stock", summary)
        self.assertIn("requires fresh technician review", summary)
        self.assertIsNotNone(context)


if __name__ == "__main__":
    unittest.main()
