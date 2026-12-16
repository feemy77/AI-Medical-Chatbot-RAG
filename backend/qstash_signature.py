"""Verify QStash webhook signatures without logging payloads or keys."""
import base64
import hashlib
import hmac
import json
import time


def _decode(part: str) -> bytes:
    return base64.urlsafe_b64decode(part + '=' * (-len(part) % 4))


def verify_qstash_signature(token: str, body: bytes, keys: list[str], url: str, now: int | None = None) -> bool:
    """Verify HS256, key rotation, destination, validity period and body hash."""
    try:
        if not isinstance(token, str) or len(token) > 8192:
            return False
        encoded_header, encoded_payload, encoded_sig = token.split('.')
        header = json.loads(_decode(encoded_header))
        claims = json.loads(_decode(encoded_payload))
        if not isinstance(header, dict) or not isinstance(claims, dict):
            return False
        if header.get('alg') != 'HS256' or claims.get('iss') != 'Upstash' or claims.get('sub') != url:
            return False
        now = int(time.time()) if now is None else now
        if not isinstance(claims.get('exp'), int) or claims['exp'] <= now:
            return False
        if not isinstance(claims.get('nbf'), int) or claims['nbf'] > now:
            return False
        expected_hash = base64.urlsafe_b64encode(hashlib.sha256(body).digest()).rstrip(b'=').decode()
        if not hmac.compare_digest(str(claims.get('body', '')).rstrip('='), expected_hash):
            return False
        signed = f'{encoded_header}.{encoded_payload}'.encode()
        signature = _decode(encoded_sig)
        return any(hmac.compare_digest(hmac.new(key.encode(), signed, hashlib.sha256).digest(), signature) for key in keys if key)
    except (ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError):
        return False
