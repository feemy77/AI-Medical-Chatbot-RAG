"""Firestore transaction adapter for background push delivery.

This module is inactive unless the server is configured with service account
credentials. Never log document contents, push endpoints or credentials.
"""
import hashlib
import json
import os
import time
import uuid


def make_firestore_client():
    import firebase_admin
    from firebase_admin import credentials, firestore
    raw = os.environ.get('FIREBASE_SERVICE_ACCOUNT_JSON', '')
    if not raw:
        raise RuntimeError('Firebase push delivery is not configured')
    try:
        app = firebase_admin.get_app('reminder-push')
    except ValueError:
        app = firebase_admin.initialize_app(credentials.Certificate(json.loads(raw)), name='reminder-push')
    return firestore.client(app=app)


class FirestorePushStore:
    def __init__(self, db): self.db = db

    def disable_expired_subscription(self, uid, subscription_id, expected_endpoint):
        """Disable only the expired endpoint, never a replacement subscription."""
        from google.cloud import firestore
        ref = self.db.collection('profiles').document(uid).collection('webPushSubscriptions').document(subscription_id)

        @firestore.transactional
        def run(tx):
            snapshot = ref.get(transaction=tx)
            data = snapshot.to_dict() or {}
            info = data.get('subscription')
            if not snapshot.exists or not isinstance(info, dict) or info.get('endpoint') != expected_endpoint:
                return False
            data['enabled'] = False
            tx.set(ref, data)
            return True
        return run(self.db.transaction())
    def _refs(self, uid, subscription_id, reminder_id):
        user = self.db.collection('profiles').document(uid)
        claim_id = hashlib.sha256((subscription_id + '\0' + reminder_id).encode()).hexdigest()
        return user, user.collection('webPushDeliveryClaims').document(claim_id)

    def claim(self, uid, subscription_id, reminder_id, day, key, expected_time, expected_endpoint, expected_timezone):
        from google.cloud import firestore
        user, claim = self._refs(uid, subscription_id, reminder_id)
        reminder = user.collection('reminders').document(reminder_id)
        status = user.collection('reminderHistory').document(f'{reminder_id}_{day}')
        subscription = user.collection('webPushSubscriptions').document(subscription_id)
        claim_id = uuid.uuid4().hex
        transaction = self.db.transaction()

        @firestore.transactional
        def run(tx):
            reminder_snap = reminder.get(transaction=tx)
            status_snap = status.get(transaction=tx)
            subscription_snap = subscription.get(transaction=tx)
            previous_snap = claim.get(transaction=tx)
            current = reminder_snap.to_dict() or {}
            status_value = (status_snap.to_dict() or {}).get('status')
            previous = previous_snap.to_dict() or {}
            subscription_value = subscription_snap.to_dict() or {}
            subscription_info = subscription_value.get('subscription')
            if (not reminder_snap.exists or not subscription_snap.exists or current.get('active', True) is False
                    or current.get('time') != expected_time or status_value in ('taken', 'skipped')
                    or subscription_value.get('enabled') is not True
                    or subscription_value.get('timezone') != expected_timezone
                    or not isinstance(subscription_info, dict)
                    or subscription_info.get('endpoint') != expected_endpoint):
                return False
            if previous.get('key') == key and (previous.get('state') == 'sent' or previous.get('leaseUntil', 0) > time.time()):
                return False
            tx.set(claim, {'key': key, 'state': 'sending', 'claimId': claim_id, 'leaseUntil': time.time() + 120})
            return True
        return claim_id if run(transaction) else None

    def _finish(self, uid, subscription_id, reminder_id, key, claim_id, success):
        from google.cloud import firestore
        _, claim = self._refs(uid, subscription_id, reminder_id)
        @firestore.transactional
        def run(tx):
            existing = claim.get(transaction=tx).to_dict() or {}
            if existing.get('key') != key or existing.get('claimId') != claim_id:
                return
            if success:
                tx.set(claim, {'key': key, 'state': 'sent'})
            else:
                tx.delete(claim)
        run(self.db.transaction())

    def release(self, uid, subscription_id, reminder_id, key, claim_id):
        self._finish(uid, subscription_id, reminder_id, key, claim_id, False)
    def complete(self, uid, subscription_id, reminder_id, key, claim_id):
        self._finish(uid, subscription_id, reminder_id, key, claim_id, True)
