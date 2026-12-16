import unittest
from types import SimpleNamespace
from unittest.mock import patch
import main


class ProviderError(Exception):
    def __init__(self, status):
        self.status_code = status


class QuotaFallbackTests(unittest.TestCase):
    def client(self, outcomes):
        calls = []
        def create(**kwargs):
            calls.append(kwargs)
            result = outcomes.pop(0)
            if isinstance(result, Exception):
                raise result
            return result
        return SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))), calls

    def test_rate_limit_tries_second_model_with_same_messages(self):
        client, calls = self.client([ProviderError(429), 'ok'])
        messages = [{'role': 'user', 'content': 'synthetic test'}]
        with patch.object(main, 'get_active_groq_model', return_value='llama-3.3-70b-versatile'):
            self.assertEqual(main.execute_groq_chat(client, messages), 'ok')
        self.assertEqual([call['model'] for call in calls], ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'])
        self.assertEqual(calls[1]['messages'], messages)

    def test_non_quota_error_is_not_retried(self):
        client, calls = self.client([ProviderError(401)])
        with patch.object(main, 'get_active_groq_model', return_value='llama-3.3-70b-versatile'):
            with self.assertRaises(ProviderError):
                main.execute_groq_chat(client, [])
        self.assertEqual(len(calls), 1)

    def test_both_models_limited_is_reported(self):
        client, calls = self.client([ProviderError(429), ProviderError(429)])
        with patch.object(main, 'get_active_groq_model', return_value='llama-3.3-70b-versatile'):
            with self.assertRaises(ProviderError) as error:
                main.execute_groq_chat(client, [])
        self.assertEqual(error.exception.status_code, 429)
        self.assertEqual(len(calls), 2)
