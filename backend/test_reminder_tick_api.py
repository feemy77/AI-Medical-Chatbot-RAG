import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
import main
from test_qstash_signature import sign


class ReminderTickApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.env = patch.dict('os.environ', {
            'QSTASH_REMINDER_CALLBACK_URL': 'https://example.test/callback',
            'QSTASH_CURRENT_SIGNING_KEY': 'key1',
            'QSTASH_NEXT_SIGNING_KEY': '',
            'WEB_PUSH_PRIVATE_KEY': 'test',
            'WEB_PUSH_SUBJECT': 'mailto:test@example.test',
        })
        self.env.start()
    def tearDown(self):
        self.env.stop(); self.client.close()
    def test_rejects_unsigned_request_without_calling_dispatcher(self):
        with patch('web_push_delivery.dispatch_tick') as dispatch:
            response = self.client.post('/api/reminder-tick', content=b'{}')
        self.assertEqual(response.status_code, 401)
        dispatch.assert_not_called()
    def test_signed_tick_calls_dispatcher(self):
        token = sign(b'{}')
        with patch('qstash_signature.time.time', return_value=150), \
             patch('firestore_push_store.make_firestore_client', return_value=object()), \
             patch('web_push_delivery.dispatch_tick', return_value={'sent': 0, 'failed': 0}) as dispatch:
            response = self.client.post('/api/reminder-tick', content=b'{}', headers={'upstash-signature': token})
        self.assertEqual(response.status_code, 200)
        dispatch.assert_called_once()
    def test_delivery_error_is_retryable_without_leaking_details(self):
        token = sign(b'{}')
        with patch('qstash_signature.time.time', return_value=150), \
             patch('firestore_push_store.make_firestore_client', return_value=object()), \
             patch('web_push_delivery.dispatch_tick', side_effect=RuntimeError('private test data')):
            response = self.client.post('/api/reminder-tick', content=b'{}', headers={'upstash-signature': token})
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('private test data', response.text)

    def test_native_session_requires_authentication(self):
        with patch('firebase_admin.auth.create_custom_token') as create:
            response = self.client.post('/api/reminder-native-session')
        self.assertEqual(response.status_code, 401)
        create.assert_not_called()

    def test_native_session_uses_only_verified_user_and_is_not_cached(self):
        self.client.app.dependency_overrides[main.authenticated_user] = lambda: {'sub': 'verified-user'}
        try:
            with patch('firestore_push_store.make_firestore_client'), \
                 patch('firebase_admin.get_app', return_value=object()), \
                 patch('firebase_admin.auth.create_custom_token', return_value=b'test-token') as create:
                response = self.client.post('/api/reminder-native-session', json={'uid': 'another-user'})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers['cache-control'], 'no-store')
            self.assertEqual(create.call_args.args[0], 'verified-user')
        finally:
            self.client.app.dependency_overrides.clear()
