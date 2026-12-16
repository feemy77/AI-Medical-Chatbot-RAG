import importlib.util
import pathlib
import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from test_qstash_signature import sign

spec = importlib.util.spec_from_file_location('reminder_function', pathlib.Path(__file__).parent.parent / 'api' / 'reminder' / 'index.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ReminderFunctionTests(unittest.TestCase):
    def test_native_session_requires_login(self):
        with TestClient(module.app) as client:
            self.assertEqual(client.post('/api/reminder-native-session').status_code, 401)

    def test_tick_requires_signature_and_accepts_valid_signature(self):
        env = {'QSTASH_REMINDER_CALLBACK_URL': 'https://example.test/callback',
               'QSTASH_CURRENT_SIGNING_KEY': 'key1', 'QSTASH_NEXT_SIGNING_KEY': '',
               'WEB_PUSH_PRIVATE_KEY': 'test', 'WEB_PUSH_SUBJECT': 'mailto:test@example.test'}
        with patch.dict('os.environ', env), TestClient(module.app) as client:
            self.assertEqual(client.post('/api/reminder-tick', content=b'{}').status_code, 401)
            with patch('qstash_signature.time.time', return_value=150), \
                 patch('firestore_push_store.make_firestore_client', return_value=object()), \
                 patch('web_push_delivery.dispatch_tick', return_value={'sent': 0, 'failed': 0}):
                self.assertEqual(client.post('/api/reminder-tick', content=b'{}', headers={'upstash-signature': sign(b'{}')}).status_code, 200)
