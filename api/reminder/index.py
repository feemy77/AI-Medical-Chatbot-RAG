"""Small, isolated reminder function; no medical data is logged."""
import os
import sys
import time

sys.path.append(os.path.join(os.path.dirname(__file__), '../../backend'))

from fastapi import FastAPI, Depends, HTTPException, Request, Response
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from qstash_signature import verify_qstash_signature

app = FastAPI()
bearer = HTTPBearer(auto_error=False)

def authenticated_user(credentials: HTTPAuthorizationCredentials = Depends(bearer)):
    if not credentials or credentials.scheme.lower() != 'bearer':
        raise HTTPException(status_code=401, detail='Sign-in required')
    project = os.getenv('FIREBASE_PROJECT_ID', 'ai-medical-chatbot-901c3')
    try:
        claims = id_token.verify_firebase_token(credentials.credentials, google_requests.Request(), audience=project)
        sub = claims.get('sub')
        if (claims.get('iss') != f'https://securetoken.google.com/{project}' or not isinstance(sub, str)
                or not 0 < len(sub) <= 128 or not isinstance(claims.get('auth_time'), (int, float))
                or claims['auth_time'] > time.time()):
            raise ValueError('Invalid Firebase claims')
        return claims
    except Exception:
        raise HTTPException(status_code=401, detail='Invalid or expired sign-in')

@app.get('/api/reminder-push-config')
def config():
    required = ('WEB_PUSH_PUBLIC_KEY', 'WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT',
                'FIREBASE_SERVICE_ACCOUNT_JSON', 'QSTASH_REMINDER_CALLBACK_URL', 'QSTASH_CURRENT_SIGNING_KEY')
    if not all(os.getenv(name, '').strip() for name in required):
        return {'available': False}
    return {'available': True, 'publicKey': os.environ['WEB_PUSH_PUBLIC_KEY']}

@app.post('/api/reminder-native-session')
def native_session(response: Response, user: dict = Depends(authenticated_user)):
    response.headers['Cache-Control'] = 'no-store'
    try:
        import firebase_admin
        from firebase_admin import auth
        from firestore_push_store import make_firestore_client
        make_firestore_client()
        token = auth.create_custom_token(user['sub'], app=firebase_admin.get_app('reminder-push'))
        return {'token': token.decode() if isinstance(token, bytes) else token}
    except Exception:
        raise HTTPException(status_code=503, detail='Native reminder sync is unavailable.')

@app.post('/api/reminder-tick')
async def tick(request: Request):
    url = os.getenv('QSTASH_REMINDER_CALLBACK_URL', '').strip()
    keys = [os.getenv('QSTASH_CURRENT_SIGNING_KEY', ''), os.getenv('QSTASH_NEXT_SIGNING_KEY', '')]
    if not url or not any(keys):
        raise HTTPException(status_code=503, detail='Background reminders are not configured.')
    body = await request.body()
    if len(body) > 1024 or not verify_qstash_signature(request.headers.get('upstash-signature', ''), body, keys, url):
        raise HTTPException(status_code=401, detail='Invalid scheduler request.')
    try:
        from firestore_push_store import make_firestore_client
        from web_push_delivery import dispatch_tick
        result = dispatch_tick(make_firestore_client(), os.getenv('WEB_PUSH_PRIVATE_KEY', ''), os.getenv('WEB_PUSH_SUBJECT', ''))
        if result['failed']:
            raise RuntimeError('Delivery failure')
        return {'ok': True}
    except Exception:
        raise HTTPException(status_code=503, detail='Background reminder delivery unavailable.')
