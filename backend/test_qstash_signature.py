import base64
import hashlib
import hmac
import json
import unittest
from qstash_signature import verify_qstash_signature


def enc(value):
    return base64.urlsafe_b64encode(value).rstrip(b'=').decode()


def sign(body, key='key1', **changes):
    claims = {'iss': 'Upstash', 'sub': 'https://example.test/callback', 'nbf': 100, 'exp': 200, 'body': enc(hashlib.sha256(body).digest())}
    claims.update(changes)
    raw = enc(json.dumps({'alg': 'HS256'}).encode()) + '.' + enc(json.dumps(claims).encode())
    return raw + '.' + enc(hmac.new(key.encode(), raw.encode(), hashlib.sha256).digest())


class QstashSignatureTests(unittest.TestCase):
    def test_valid_and_rotated_keys(self):
        body = b'{}'
        for key in ('key1', 'key2'):
            self.assertTrue(verify_qstash_signature(sign(body, key), body, ['key1', 'key2'], 'https://example.test/callback', 150))

    def test_rejects_tampered_or_expired_requests(self):
        body = b'{}'
        for token, data, url, now in [(sign(body), b'changed', 'https://example.test/callback', 150), (sign(body), body, 'https://wrong.test', 150), (sign(body), body, 'https://example.test/callback', 200), ('bad', body, 'https://example.test/callback', 150), (sign(body, 'other'), body, 'https://example.test/callback', 150)]:
            self.assertFalse(verify_qstash_signature(token, data, ['key1'], url, now))

    def test_rejects_non_object_header_and_oversized_token(self):
        malformed = enc(b'[]') + '.' + enc(b'{}') + '.' + enc(b'x')
        self.assertFalse(verify_qstash_signature(malformed, b'{}', ['key1'], 'https://example.test/callback', 150))
        self.assertFalse(verify_qstash_signature('x' * 9000, b'{}', ['key1'], 'https://example.test/callback', 150))
