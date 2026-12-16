import unittest
from unittest.mock import patch
from firestore_push_store import FirestorePushStore


class Snapshot:
    def __init__(self, data): self.data = data; self.exists = data is not None
    def to_dict(self): return self.data


class Ref:
    def __init__(self, db, path): self.db = db; self.path = path
    def collection(self, name): return Collection(self.db, self.path + '/' + name)
    def get(self, transaction=None): return Snapshot(self.db.rows.get(self.path))


class Collection:
    def __init__(self, db, path): self.db = db; self.path = path
    def document(self, name): return Ref(self.db, self.path + '/' + name)


class Transaction:
    def __init__(self, db): self.db = db
    def set(self, ref, data): self.db.rows[ref.path] = data
    def delete(self, ref): self.db.rows.pop(ref.path, None)


class Database:
    def __init__(self): self.rows = {}
    def collection(self, name): return Collection(self, name)
    def transaction(self): return Transaction(self)


class FirestorePushStoreTests(unittest.TestCase):
    def setUp(self):
        self.db = Database(); self.store = FirestorePushStore(self.db)
        self.db.rows['profiles/u/reminders/r'] = {'time': '09:00', 'active': True}
        self.db.rows['profiles/u/webPushSubscriptions/s'] = {'enabled': True, 'timezone': 'Asia/Karachi', 'subscription': {'endpoint': 'https://fcm.googleapis.com/fake'}}
        self.patch = patch('google.cloud.firestore.transactional', side_effect=lambda fn: fn)
        self.patch.start()
    def tearDown(self): self.patch.stop()
    def claim(self): return self.store.claim('u', 's', 'r', '2026-12-16', '2026-12-16:1', '09:00', 'https://fcm.googleapis.com/fake', 'Asia/Karachi')
    def test_status_and_changed_reminder_prevent_claim(self):
        for status in ('taken', 'skipped'):
            self.db.rows['profiles/u/reminderHistory/r_2026-12-16'] = {'status': status}
            self.assertIsNone(self.claim())
        self.db.rows.pop('profiles/u/reminderHistory/r_2026-12-16')
        self.db.rows['profiles/u/reminders/r']['time'] = '10:00'
        self.assertIsNone(self.claim())
    def test_claim_deduplicates_and_failure_can_retry(self):
        first = self.claim(); self.assertTrue(first); self.assertIsNone(self.claim())
        self.store.release('u', 's', 'r', '2026-12-16:1', first)
        second = self.claim(); self.assertTrue(second)
        self.store.complete('u', 's', 'r', '2026-12-16:1', second)
        self.assertIsNone(self.claim())
    def test_deleted_subscription_cannot_claim(self):
        self.db.rows.pop('profiles/u/webPushSubscriptions/s')
        self.assertIsNone(self.claim())

    def test_expiry_does_not_disable_a_replaced_endpoint(self):
        path = 'profiles/u/webPushSubscriptions/s'
        self.db.rows[path]['subscription']['endpoint'] = 'https://fcm.googleapis.com/new'
        self.assertFalse(self.store.disable_expired_subscription('u', 's', 'https://fcm.googleapis.com/old'))
        self.assertTrue(self.db.rows[path]['enabled'])
        self.assertTrue(self.store.disable_expired_subscription('u', 's', 'https://fcm.googleapis.com/new'))
        self.assertFalse(self.db.rows[path]['enabled'])

    def test_disabled_or_changed_timezone_cannot_claim(self):
        subscription = self.db.rows['profiles/u/webPushSubscriptions/s']
        subscription['enabled'] = False
        self.assertIsNone(self.claim())
        subscription['enabled'] = True
        subscription['timezone'] = 'Europe/London'
        self.assertIsNone(self.claim())
