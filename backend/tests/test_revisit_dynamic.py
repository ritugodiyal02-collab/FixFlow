import unittest
from datetime import datetime, timedelta, timezone
from app.revisit_service import get_slot_templates, IST

class RevisitDynamicTests(unittest.TestCase):
    def test_get_slot_templates_only_returns_future_slots(self):
        # Set "now" to a specific time: 2026-12-12 14:00 IST
        now = datetime(2026, 12, 12, 14, 0, tzinfo=IST)
        
        templates = get_slot_templates(now=now)
        
        for template in templates:
            start_dt = datetime.fromisoformat(template["startIso"])
            self.assertGreater(start_dt, now, f"Slot {template['id']} starts in the past or now")
            
        # Check that SLOT-2026-12-12-AM1 is NOT present
        self.assertFalse(any(t["id"] == "SLOT-2026-12-12-AM1" for t in templates))
        
        # Check that SLOT-2026-12-12-PM1 is NOT present (starts exactly at 14:00)
        self.assertFalse(any(t["id"] == "SLOT-2026-12-12-PM1" for t in templates))
        
        # Check that SLOT-2026-12-12-PM2 IS present (starts at 16:30)
        self.assertTrue(any(t["id"] == "SLOT-2026-12-12-PM2" for t in templates))

    def test_get_slot_templates_timezone_handling(self):
        # Test with a time that would be yesterday in UTC but today in IST
        # 2026-12-13 01:00 IST is 2026-12-12 19:30 UTC
        now_ist = datetime(2026, 12, 13, 1, 0, tzinfo=IST)
        
        templates = get_slot_templates(now=now_ist)
        
        # All slots should be on Dec 13 or later
        for t in templates:
            start_dt = datetime.fromisoformat(t["startIso"])
            self.assertGreaterEqual(start_dt.date(), now_ist.date())
            self.assertEqual(start_dt.tzinfo, IST)

    def test_get_slot_templates_empty_if_far_future(self):
        # If we ask for slots but we are in 2027, and the generator only goes for 3 days from now
        # Actually it generates based on `now`, so it should never be empty unless day_slots is empty.
        now = get_slot_templates()
        self.assertGreater(len(now), 0)

if __name__ == "__main__":
    unittest.main()
