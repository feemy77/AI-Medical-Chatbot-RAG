import unittest
from unittest.mock import Mock
from qstash_scheduler import create_reminder_tick


class QStashSchedulerTests(unittest.TestCase):
    def test_schedule_has_no_medical_payload(self):
        session = Mock()
        session.post.return_value.json.return_value = {'scheduleId': 'schedule-test'}
        self.assertEqual(create_reminder_tick('test-token', 'https://example.test/api/reminder-tick', session), 'schedule-test')
        call = session.post.call_args
        self.assertEqual(call.kwargs['json'], {})
        self.assertEqual(call.kwargs['headers']['Upstash-Cron'], '*/2 * * * *')

    def test_insecure_or_invalid_callback_rejected(self):
        session = Mock()
        for destination in ('http://example.test', 'https://user:password@example.test', 'not-a-url'):
            with self.assertRaises(ValueError):
                create_reminder_tick('token', destination, session)
        session.post.assert_not_called()
