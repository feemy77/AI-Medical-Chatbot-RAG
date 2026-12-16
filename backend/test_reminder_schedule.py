import unittest
from datetime import datetime
from reminder_schedule import due_followup_slot, next_delivery_key


class ReminderScheduleTests(unittest.TestCase):
    def test_interval_and_before_due(self):
        for hour, minute, expected in [(8, 59, None), (9, 0, 0), (9, 29, 0), (9, 30, 1), (10, 0, 2)]:
            self.assertEqual(due_followup_slot('09:00', None, datetime(2026, 12, 16, hour, minute)), expected)

    def test_both_statuses_stop_followups(self):
        for status in ('taken', 'skipped'):
            self.assertIsNone(due_followup_slot('09:00', status, datetime(2026, 12, 16, 10)))

    def test_late_evening_and_new_day(self):
        self.assertEqual(due_followup_slot('23:00', None, datetime(2026, 12, 16, 23, 30)), 1)
        self.assertIsNone(due_followup_slot('23:00', None, datetime(2026, 12, 17, 0, 0)))

    def test_invalid_time(self):
        for value in ('', '9:00', '25:00', '12:60', 'aa:bb'):
            self.assertIsNone(due_followup_slot(value, None, datetime(2026, 12, 16, 10)))

    def test_delivery_key_deduplicates_a_slot_and_resets_each_day(self):
        first = next_delivery_key('med', '09:00', None, datetime(2026, 12, 16, 9, 30), None)
        self.assertEqual(first, '2026-12-16:1')
        self.assertIsNone(next_delivery_key('med', '09:00', None, datetime(2026, 12, 16, 9, 35), first))
        self.assertEqual(next_delivery_key('med', '09:00', None, datetime(2026, 12, 16, 10), first), '2026-12-16:2')
        self.assertEqual(next_delivery_key('med', '09:00', None, datetime(2026, 12, 17, 9), first), '2026-12-17:0')

    def test_confirmed_dose_never_returns_delivery_key(self):
        for status in ('taken', 'skipped'):
            self.assertIsNone(next_delivery_key('med', '09:00', status, datetime(2026, 12, 16, 10), None))
