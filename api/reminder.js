import crypto from 'node:crypto';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import * as webpush from 'web-push';

export const config = { api: { bodyParser: false }, maxDuration: 60 };

export function verifySignature(token, body, keys, url, now = Math.floor(Date.now() / 1000)) {
  try {
    const [h, p, s, extra] = token.split('.');
    if (!h || !p || !s || extra || token.length > 8192) return false;
    const head = JSON.parse(Buffer.from(h, 'base64url'));
    const claims = JSON.parse(Buffer.from(p, 'base64url'));
    if (head.alg !== 'HS256' || claims.iss !== 'Upstash' || claims.sub !== url ||
        !Number.isInteger(claims.exp) || claims.exp <= now || !Number.isInteger(claims.nbf) || claims.nbf > now ||
        claims.body?.replace(/=+$/, '') !== crypto.createHash('sha256').update(body).digest('base64url')) return false;
    const signature = Buffer.from(s, 'base64url');
    return keys.filter(Boolean).some(key => {
      const expected = crypto.createHmac('sha256', key).update(`${h}.${p}`).digest();
      return expected.length === signature.length && crypto.timingSafeEqual(expected, signature);
    });
  } catch { return false; }
}

export function dueSlot(time, timezone, date = new Date()) {
  if (!/^\d\d:\d\d$/.test(time || '')) return null;
  const [hour, minute] = time.split(':').map(Number);
  if (hour > 23 || minute > 59) return null;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(date).map(x => [x.type, x.value]));
    const elapsed = Number(parts.hour) * 60 + Number(parts.minute) - hour * 60 - minute;
    return elapsed < 0 ? null : { day:`${parts.year}-${parts.month}-${parts.day}`, slot:Math.floor(elapsed / 30) };
  } catch { return null; }
}

function pushEndpoint(endpoint) {
  try { const u = new URL(endpoint); return u.protocol === 'https:' && !u.username && !u.password && !u.hash && (!u.port || u.port === '443') && (u.hostname === 'fcm.googleapis.com' || u.hostname === 'updates.push.services.mozilla.com' || u.hostname === 'web.push.apple.com' || u.hostname.endsWith('.push.apple.com')); }
  catch { return false; }
}
function firebase() {
  return getApps().find(a => a.name === 'reminder-push') || initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)) }, 'reminder-push');
}
async function bodyBytes(req) {
  let chunks = [], length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > 1024) throw new Error('Body too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

async function deliver(db, now) {
  const subscriptions = await db.collectionGroup('webPushSubscriptions').get();
  let failed = 0;
  for (const doc of subscriptions.docs) {
    const user = doc.ref.parent.parent;
    if (!user || user.parent.id !== 'profiles') continue;
    const sub = doc.data(), info = sub.subscription;
    if (!sub.enabled || !info || !pushEndpoint(info.endpoint)) continue;
    const reminders = await user.collection('reminders').get();
    for (const reminder of reminders.docs) {
      const data = reminder.data(), due = dueSlot(data.time, sub.timezone, now);
      if (!due || data.active === false) continue;
      const key = `${due.day}:${due.slot}`;
      const claim = user.collection('webPushDeliveryClaims').doc(crypto.createHash('sha256').update(`${doc.id}\0${reminder.id}`).digest('hex'));
      const status = user.collection('reminderHistory').doc(`${reminder.id}_${due.day}`);
      const claimId = crypto.randomUUID();
      const allowed = await db.runTransaction(async tx => {
        const [r, s, b, previous] = await Promise.all([tx.get(reminder.ref), tx.get(status), tx.get(doc.ref), tx.get(claim)]);
        const current = r.data(), subNow = b.data(), prior = previous.data() || {};
        if (!r.exists || !b.exists || current.active === false || current.time !== data.time || ['taken','skipped'].includes(s.data()?.status) || !subNow.enabled || subNow.timezone !== sub.timezone || subNow.subscription?.endpoint !== info.endpoint) return false;
        if (prior.key === key && (prior.state === 'sent' || prior.leaseUntil > Date.now())) return false;
        tx.set(claim, {key, state:'sending', claimId, leaseUntil:Date.now()+120000}); return true;
      });
      if (!allowed) continue;
      let success = false, expired = false;
      try { await webpush.sendNotification(info, null, { TTL:60, timeout:10000 }); success = true; }
      catch (e) { expired = [404,410].includes(e.statusCode); if (!expired) failed++; }
      await db.runTransaction(async tx => {
        const old = await tx.get(claim);
        const browser = expired ? await tx.get(doc.ref) : null;
        if (old.data()?.claimId === claimId && old.data()?.key === key) {
          if (success) tx.set(claim, {key,state:'sent'}); else tx.delete(claim);
        }
        if (expired && browser?.data()?.subscription?.endpoint === info.endpoint) tx.update(doc.ref, {enabled:false});
      });
    }
  }
  return {failed};
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const path = new URL(req.url, 'https://local.invalid').pathname;
  const required = ['WEB_PUSH_PUBLIC_KEY','WEB_PUSH_PRIVATE_KEY','WEB_PUSH_SUBJECT','FIREBASE_SERVICE_ACCOUNT_JSON','QSTASH_REMINDER_CALLBACK_URL','QSTASH_CURRENT_SIGNING_KEY'];
  if (path === '/api/reminder-push-config' && req.method === 'GET') return res.json(required.every(k => process.env[k]) ? {available:true, publicKey:process.env.WEB_PUSH_PUBLIC_KEY} : {available:false});
  try {
    if (path === '/api/reminder-native-session' && req.method === 'POST') {
      const token = /^Bearer (.+)$/i.exec(req.headers.authorization || '')?.[1];
      if (!token) return res.status(401).json({detail:'Sign-in required'});
      let claims;
      try { claims = await getAuth(firebase()).verifyIdToken(token); } catch { return res.status(401).json({detail:'Invalid or expired sign-in'}); }
      return res.json({token:await getAuth(firebase()).createCustomToken(claims.uid)});
    }
    if (path === '/api/reminder-tick' && req.method === 'POST') {
      const raw = await bodyBytes(req), url = process.env.QSTASH_REMINDER_CALLBACK_URL;
      if (!url || !process.env.QSTASH_CURRENT_SIGNING_KEY) return res.status(503).json({detail:'Background reminders are not configured.'});
      if (!verifySignature(req.headers['upstash-signature'] || '',raw,[process.env.QSTASH_CURRENT_SIGNING_KEY,process.env.QSTASH_NEXT_SIGNING_KEY],url)) return res.status(401).json({detail:'Invalid scheduler request.'});
      webpush.setVapidDetails(process.env.WEB_PUSH_SUBJECT, process.env.WEB_PUSH_PUBLIC_KEY, process.env.WEB_PUSH_PRIVATE_KEY);
      const result = await deliver(getFirestore(firebase()),new Date());
      return result.failed ? res.status(503).json({detail:'Background reminder delivery unavailable.'}) : res.json({ok:true});
    }
    return res.status(404).json({detail:'Not found'});
  } catch { return res.status(503).json({detail:'Reminder service unavailable.'}); }
}
