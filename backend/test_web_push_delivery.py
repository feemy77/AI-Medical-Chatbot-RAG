import unittest
from unittest.mock import Mock, patch
from datetime import datetime, timezone
from web_push_delivery import dispatch_one, dispatch_tick, valid_push_endpoint


class FakeStore:
    def __init__(self): self.status = None; self.claimed = set(); self.completed = set()
    def claim(self, uid, subscription_id, reminder_id, day, key, expected_time, expected_endpoint, expected_timezone):
        identity = (uid, subscription_id, reminder_id, key)
        if self.status in ('taken', 'skipped') or identity in self.claimed: return False
        self.claimed.add(identity); return 'claim-1'
    def release(self, uid, subscription_id, reminder_id, key, claim_id): self.claimed.discard((uid, subscription_id, reminder_id, key))
    def complete(self, uid, subscription_id, reminder_id, key, claim_id): self.completed.add((uid, subscription_id, reminder_id, key))


class WebPushTests(unittest.TestCase):
    def setUp(self):
        self.store = FakeStore(); self.sent = []
        self.subscription = {'timezone': 'Asia/Karachi', 'subscription': {'endpoint': 'https://fcm.googleapis.com/fcm/send/fake', 'keys': {'p256dh': 'fake', 'auth': 'fake'}}}
        self.reminder = {'time': '09:00', 'active': True}
        self.now = datetime(2026, 12, 16, 4, 30, tzinfo=timezone.utc)
    def dispatch(self): return dispatch_one(self.store, self.sent.append, 'user', 'browser', self.subscription, 'medicine', self.reminder, self.now)
    def test_taken_and_skipped_never_send(self):
        for status in ('taken', 'skipped'):
            self.store.status = status
            self.assertEqual(self.dispatch(), 'cancelled_or_sent')
        self.assertEqual(self.sent, [])
    def test_duplicate_slot_only_sends_once(self):
        self.assertEqual(self.dispatch(), 'sent')
        self.assertEqual(self.dispatch(), 'cancelled_or_sent')
        self.assertEqual(len(self.sent), 1)
    def test_failed_delivery_is_retryable(self):
        def fail(_): raise RuntimeError('offline')
        self.assertEqual(dispatch_one(self.store, fail, 'user', 'browser', self.subscription, 'medicine', self.reminder, self.now), 'failed')
        self.assertEqual(self.dispatch(), 'sent')
    def test_expired_subscription_stops_retries(self):
        self.store.disable_expired_subscription = Mock()
        error = RuntimeError('expired')
        error.response = Mock(status_code=410)
        def fail(_): raise error
        self.assertEqual(dispatch_one(self.store, fail, 'user', 'browser', self.subscription, 'medicine', self.reminder, self.now), 'expired')
        self.store.disable_expired_subscription.assert_called_once_with('user', 'browser', self.subscription['subscription']['endpoint'])
    def test_rejects_attacker_controlled_url(self):
        for url in ('http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.attacker.test/x', 'https://127.0.0.1/x', 'https://x:y@fcm.googleapis.com/x'):
            self.assertFalse(valid_push_endpoint(url))

    def test_tick_connects_firestore_records_to_push_and_respects_status(self):
        subscription_doc = Mock(); subscription_doc.id = 'browser'
        parent = subscription_doc.reference.parent.parent
        parent.id = 'user'; parent.parent.id = 'profiles'
        subscription_doc.to_dict.return_value = {**self.subscription, 'enabled': True}
        reminder_doc = Mock(); reminder_doc.id = 'medicine'; reminder_doc.to_dict.return_value = self.reminder
        parent.collection.return_value.stream.return_value = [reminder_doc]
        db = Mock(); db.collection_group.return_value.stream.return_value = [subscription_doc]
        with patch('firestore_push_store.FirestorePushStore', return_value=self.store), patch('pywebpush.webpush') as send:
            self.store.status = 'taken'
            self.assertEqual(dispatch_tick(db, 'private-test', 'mailto:test@example.test', self.now)['sent'], 0)
            self.store.status = None
            self.assertEqual(dispatch_tick(db, 'private-test', 'mailto:test@example.test', self.now)['sent'], 1)
            self.assertEqual(dispatch_tick(db, 'private-test', 'mailto:test@example.test', self.now)['sent'], 0)
        self.assertEqual(send.call_count, 1)
        self.assertIsNone(send.call_args.kwargs['data'])
