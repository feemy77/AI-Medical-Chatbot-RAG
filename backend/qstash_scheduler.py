"""Configure the QStash recurring trigger; payload contains no patient data."""
from urllib.parse import urlsplit

import requests


def create_reminder_tick(token: str, callback_url: str, session=requests):
    """Create one two-minute trigger (720 deliveries/day before retries).

    The callback must separately verify QStash's signature. The schedule uses
    an empty payload, and must not contain user identifiers or health data.
    """
    target = urlsplit(callback_url)
    if not token or target.scheme != 'https' or not target.hostname or target.username or target.password or target.fragment:
        raise ValueError('Valid QStash token and HTTPS callback URL required')
    response = session.post(
        f'https://qstash.upstash.io/v2/schedules/{callback_url}',
        headers={'Authorization': f'Bearer {token}', 'Upstash-Cron': '*/2 * * * *',
                 'Upstash-Schedule-Id': 'medassist-reminder-tick', 'Content-Type': 'application/json'},
        json={}, timeout=15,
    )
    response.raise_for_status()
    result = response.json()
    if not isinstance(result, dict) or not isinstance(result.get('scheduleId'), str):
        raise ValueError('Invalid scheduler response')
    return result['scheduleId']
