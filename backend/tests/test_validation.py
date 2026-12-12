
import unittest

from pydantic import ValidationError

from app.schemas import CreateVisitReportRequest
from app.validation import validate_visit_report_input


class VisitValidationTests(unittest.TestCase):

    def make_report(self, **overrides):
        data = {
            "technicianId": "TECH-101",
            "technicianName": "Demo Technician",
            "visitDateTimeIso": "2026-12-06T10:00:00Z",
            "workPerformed": "Inspected AC unit",
            "observations": "Compressor is not starting",
            "diagnosis": "Possible capacitor failure",
            "outcome": "INCOMPLETE",
            "incompleteReason": "Required part unavailable",
            "requiredPartSku": "CAP-001",
            "requiredPartName": "AC capacitor",
            "requiredQuantity": 2,
        }
        data.update(overrides)
        return CreateVisitReportRequest(**data)

    def test_valid_incomplete_visit(self):
        report = self.make_report()
        self.assertEqual(validate_visit_report_input(report), {})

    def test_incomplete_visit_requires_part(self):
        report = self.make_report(requiredPartName=None)
        errors = validate_visit_report_input(report)
        self.assertIn("requiredPartName", errors)

    def test_quantity_above_limit_is_rejected(self):
        report = self.make_report(requiredQuantity=21)
        errors = validate_visit_report_input(report)
        self.assertIn("requiredQuantity", errors)

    def test_completed_visit_does_not_require_part(self):
        report = self.make_report(
            outcome="COMPLETED",
            incompleteReason=None,
            requiredPartSku=None,
            requiredPartName=None,
            requiredQuantity=None,
        )
        self.assertEqual(validate_visit_report_input(report), {})

    def test_short_diagnosis_is_rejected(self):
        report = self.make_report(diagnosis="Bad")
        errors = validate_visit_report_input(report)
        self.assertIn("diagnosis", errors)

    def test_editable_timestamps_are_validated(self):
        report = self.make_report(
            visitStartIso="2026-12-06T10:00:00Z",
            visitEndIso="2026-12-06T10:45:00Z",
        )
        self.assertEqual(validate_visit_report_input(report), {})

        invalid = self.make_report(
            visitStartIso="2026-12-06T11:00:00Z",
            visitEndIso="2026-12-06T10:45:00Z",
        )
        self.assertIn("visitEndIso", validate_visit_report_input(invalid))

    def test_system_submission_timestamp_cannot_be_supplied(self):
        with self.assertRaises(ValidationError):
            self.make_report(submittedAtIso="2026-12-06T10:00:00Z")


if __name__ == "__main__":
    unittest.main()
