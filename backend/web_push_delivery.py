"""Background medicine push delivery helpers.

The caller supplies a store that atomically checks today's status and claims a
delivery slot. No patient or medicine details are sent to the push service.
"""
from datetime import datetime, timezone
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from reminder_schedule import next_delivery_key


def valid_push_endpoint(endpoint: str) -> bool:
    try:
        url = urlsplit(endpoint)
        host = (url.hostname or '').lower()
        allowed = (host == 'fcm.googleapis.com' or host == 'updates.push.services.mozilla.com'
                   or host == 'web.push.apple.com' or host.endswith('.push.apple.com'))
        return url.scheme == 'https' and allowed and not url.username and not url.password and not url.fragment and url.port in (None, 443)
    except (ValueError, TypeError):
        return False


def dispatch_one(store, send, uid: str, subscription_id: str, subscription: dict,
                 reminder_id: str, reminder: dict, now: datetime) -> str:
    """Claim one time slot and send a generic push; release failed claims.

    A cancellation can race with an already in-flight notification. The store
    must atomically read today's status and claim the slot before this call.
    """
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError('A timezone-aware current time is required')
    if not reminder.get('active', True):
        return 'inactive'
    try:
        local_now = now.astimezone(ZoneInfo(subscription.get('timezone', '')))
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        return 'invalid_timezone'
    info = subscription.get('subscription') or {}
    if not isinstance(info, dict) or not valid_push_endpoint(info.get('endpoint', '')):
        return 'invalid_subscription'
    delivery_key = next_delivery_key(reminder_id, reminder.get('time', ''), None, local_now, None)
    if delivery_key is None:
        return 'not_due'
    day = local_now.date().isoformat()
    claim_id = store.claim(uid, subscription_id, reminder_id, day, delivery_key, reminder.get('time', ''), info.get('endpoint', ''), subscription.get('timezone', ''))
    if not claim_id:
        return 'cancelled_or_sent'
    try:
        send(info)
    except Exception as error:
        store.release(uid, subscription_id, reminder_id, delivery_key, claim_id)
        # A permanently expired push endpoint must not consume QStash retries
        # indefinitely. Check the endpoint again atomically before disabling it.
        response = getattr(error, 'response', None)
        if getattr(response, 'status_code', None) in (404, 410):
            store.disable_expired_subscription(uid, subscription_id, info['endpoint'])
            return 'expired'
        return 'failed'
    store.complete(uid, subscription_id, reminder_id, delivery_key, claim_id)
    return 'sent'


def dispatch_tick(db, vapid_private_key: str, vapid_subject: str, now: datetime | None = None):
    """Deliver due generic reminders from Firestore-backed subscriptions."""
    if not vapid_private_key or not vapid_subject.startswith(('mailto:', 'https://')):
        raise RuntimeError('Web push is not configured')
    from pywebpush import webpush
    from firestore_push_store import FirestorePushStore
    now = now or datetime.now(timezone.utc)
    store = FirestorePushStore(db)
    failures = 0
    sent = 0
    for document in db.collection_group('webPushSubscriptions').stream():
        parent = document.reference.parent.parent
        if parent is None or parent.parent.id != 'profiles':
            continue
        subscription = document.to_dict() or {}
        if subscription.get('enabled') is not True:
            continue
        for reminder in parent.collection('reminders').stream():
            def send(info):
                webpush(subscription_info=info, data=None, vapid_private_key=vapid_private_key,
                        vapid_claims={'sub': vapid_subject}, ttl=60, timeout=10)
            result = dispatch_one(store, send, parent.id, document.id, subscription, reminder.id, reminder.to_dict() or {}, now)
            sent += result == 'sent'
            failures += result == 'failed'
    return {'sent': sent, 'failed': failures}
