import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import main


class RecordSecurityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.old_db = main.DB_NAME
        self.old_legacy_db = main.LEGACY_TEMP_DB
        main.DB_NAME = os.path.join(self.temp.name, 'test.db')
        main.LEGACY_TEMP_DB = os.path.join(self.temp.name, 'nonexistent.db')
        main.init_db()
        self.client = TestClient(main.app)

    def tearDown(self):
        self.client.close()
        main.DB_NAME = self.old_db
        main.LEGACY_TEMP_DB = self.old_legacy_db
        self.temp.cleanup()

    def request_as(self, uid, method, path, **kwargs):
        with patch.object(main.id_token, 'verify_firebase_token', return_value={'sub': uid, 'email': uid + '@example.test', 'iss': 'https://securetoken.google.com/ai-medical-chatbot-901c3', 'auth_time': 1}):
            return self.client.request(method, path, headers={'Authorization': 'Bearer test'}, **kwargs)

    def test_authentication_required_and_invalid_token_rejected(self):
        self.assertEqual(self.client.get('/api/chats/alice').status_code, 401)
        with patch.object(main.id_token, 'verify_firebase_token', side_effect=ValueError('invalid')):
            self.assertEqual(self.client.get('/api/chats/alice', headers={'Authorization': 'Bearer invalid'}).status_code, 401)
        self.assertEqual(self.client.get('/api/debug').status_code, 404)

    def test_ownership_across_record_types(self):
        records = [
            ('chats', {'chat_id': 'shared', 'title': 'private', 'messages': []}, 'shared'),
            ('vitals', {'id': 'shared', 'notes': 'private'}, 'shared'),
            ('reminders', {'id': 'shared', 'medicine_name': 'private', 'reminder_time': '12:00'}, 'shared'),
        ]
        for resource, payload, record_id in records:
            with self.subTest(resource=resource):
                self.assertEqual(self.request_as('alice', 'POST', f'/api/{resource}/save', json=payload).status_code, 200)
                self.assertEqual(self.request_as('bob', 'GET', f'/api/{resource}/alice').status_code, 403)
                self.request_as('bob', 'POST', f'/api/{resource}/save', json=payload)
                self.request_as('bob', 'DELETE', f'/api/{resource}/{record_id}')
                self.assertEqual(len(self.request_as('alice', 'GET', f'/api/{resource}/alice').json()), 1)
                self.assertEqual(self.request_as('bob', 'GET', f'/api/{resource}/bob').json(), [])

    def test_profile_cannot_impersonate_another_user(self):
        self.request_as('alice', 'POST', '/api/profile/save', json={'uid': 'bob', 'email': 'bob@example.test', 'name': 'Alice'})
        self.assertEqual(self.request_as('bob', 'GET', '/api/profile/alice').status_code, 403)
        self.assertEqual(self.request_as('alice', 'GET', '/api/profile/alice').json()['name'], 'Alice')
        self.assertNotEqual(self.request_as('bob', 'GET', '/api/profile/bob').json()['name'], 'Alice')


if __name__ == '__main__':
    unittest.main()
