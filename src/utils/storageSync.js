/**
 * Dual-persistence sync utilities (Firestore + Backend SQLite + localStorage cache)
 * Ensures user profiles, chat consultations, and BMI/vitals records are never lost.
 */
import { doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { auth } from '../firebase';
import { Capacitor } from '@capacitor/core';

export const BACKEND_URL = Capacitor.isNativePlatform()
  ? (import.meta.env.VITE_NATIVE_API_URL || 'https://ai-medical-chatbot-rag.vercel.app')
  : (import.meta.env.VITE_API_URL || '');

async function backendFetch(url, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign-in required');
  const token = await user.getIdToken();
  return fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
}

/**
 * Convert Firestore Timestamp, ISO string, Date, or epoch ms to numeric milliseconds.
 */
export function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  if (ts instanceof Date) return ts.getTime();
  return 0;
}

/**
 * Format any supported timestamp value into a readable date/time string.
 */
export function formatTimestamp(ts) {
  const ms = toMillis(ts);
  if (!ms) return 'Recent';
  const d = new Date(ms);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function getCacheKey(user, suffix) {
  const id = user?.uid || user?.email || 'anon';
  return `aiMedical_${suffix}_${id}`;
}

export function readLocalCache(user, suffix, fallback = []) {
  try {
    const raw = localStorage.getItem(getCacheKey(user, suffix));
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocalCache(user, suffix, data) {
  try {
    localStorage.setItem(getCacheKey(user, suffix), JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && typeof m.text === 'string')
    .map((m) => ({
      sender: m.sender === 'user' ? 'user' : 'ai',
      text: m.text,
    }));
}

export function mergeRecordsById(primary = [], secondary = [], timeField = 'updatedAt') {
  const map = new Map();
  for (const item of [...secondary, ...primary]) {
    if (!item || !item.id) continue;
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
      continue;
    }
    const existingMs = toMillis(existing[timeField] || existing.createdAt);
    const nextMs = toMillis(item[timeField] || item.createdAt);
    const existingLen = Array.isArray(existing.savedChat) ? existing.savedChat.length : 0;
    const nextLen = Array.isArray(item.savedChat) ? item.savedChat.length : 0;
    if (nextMs > existingMs || (nextMs === existingMs && nextLen >= existingLen)) {
      map.set(item.id, { ...existing, ...item });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => toMillis(b[timeField] || b.createdAt) - toMillis(a[timeField] || a.createdAt)
  );
}

// ── PROFILE SYNC ───────────────────────────────────────────────────────────────
export async function saveProfileToBackend(user, fields) {
  if (!user) return false;
  const payload = {
    uid: user.uid || '',
    email: user.email || '',
    name: fields.name || user.displayName || 'Patient',
    profile_pic: fields.profilePic ?? fields.profile_pic ?? null,
    age: String(fields.age ?? ''),
    gender: fields.gender || '',
    blood_group: fields.bloodGroup ?? fields.blood_group ?? '',
    allergies: fields.allergies || 'None',
  };
  writeLocalCache(user, 'profile', payload);
  const res = await backendFetch(`${BACKEND_URL}/api/profile/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Backend profile save failed (${res.status})`);
  return true;
}

export async function fetchProfileFromBackend(user) {
  if (!user) return null;
  const keys = [user.uid].filter(Boolean);
  for (const key of keys) {
    try {
      const res = await backendFetch(`${BACKEND_URL}/api/profile/${encodeURIComponent(key)}`);
      if (res.ok) {
        const data = await res.json();
        if (data && (data.email || data.uid)) {
          return {
            uid: data.uid || user.uid,
            email: data.email || user.email,
            name: data.name || 'Patient',
            profilePic: data.profilePic ?? data.profile_pic ?? null,
            age: data.age || '',
            gender: data.gender || '',
            bloodGroup: data.bloodGroup ?? data.blood_group ?? '',
            allergies: data.allergies || 'None',
          };
        }
      }
    } catch {
      // Try next key or fallback
    }
  }
  return readLocalCache(user, 'profile', null);
}

// ── CHATS SYNC ─────────────────────────────────────────────────────────────────
export async function fetchChatsFromBackend(user) {
  if (!user) return [];
  const keys = [user.uid].filter(Boolean);
  let merged = [];
  for (const key of keys) {
    try {
      const res = await backendFetch(`${BACKEND_URL}/api/chats/${encodeURIComponent(key)}`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          merged = mergeRecordsById(merged, list, 'updatedAt');
        }
      }
    } catch {
      // Ignore single lookup failure
    }
  }
  return merged;
}

export async function saveChatEverywhere(db, user, { id, title, savedChat }) {
  if (!user) return { firestoreOk: false, backendOk: false };
  const nowIso = new Date().toISOString();
  const cleanMsgs = sanitizeMessages(savedChat);

  const [fsRes, beRes] = await Promise.allSettled([
    setDoc(
      doc(db, 'profiles', user.uid, 'chats', id),
      {
        title,
        savedChat: cleanMsgs,
        userEmail: user.email || '',
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
      },
      { merge: true }
    ),
    backendFetch(`${BACKEND_URL}/api/chats/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: id,
        user_uid: user.uid || '',
        user_email: user.email || '',
        title,
        messages: cleanMsgs,
        updated_at: nowIso,
      }),
    }).then((r) => {
      if (!r.ok) throw new Error(`Backend chat save failed (${r.status})`);
      return r.json();
    }),
  ]);

  return {
    firestoreOk: fsRes.status === 'fulfilled',
    backendOk: beRes.status === 'fulfilled',
    firestoreError: fsRes.status === 'rejected' ? fsRes.reason?.message : null,
    backendError: beRes.status === 'rejected' ? beRes.reason?.message : null,
  };
}

export async function renameChatEverywhere(db, user, chatId, title) {
  if (!user) return;
  const cleanTitle = title.trim();
  await Promise.allSettled([
    updateDoc(doc(db, 'profiles', user.uid, 'chats', chatId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
      updatedAtMs: Date.now(),
    }),
    backendFetch(`${BACKEND_URL}/api/chats/${encodeURIComponent(chatId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: cleanTitle }),
    }),
  ]);
}

export async function deleteChatEverywhere(db, user, chatId) {
  if (!user) return;
  await Promise.allSettled([
    deleteDoc(doc(db, 'profiles', user.uid, 'chats', chatId)),
    backendFetch(`${BACKEND_URL}/api/chats/${encodeURIComponent(chatId)}`, {
      method: 'DELETE',
    }),
  ]);
}

// ── VITALS / BMI SYNC ──────────────────────────────────────────────────────────
export async function fetchVitalsFromBackend(user) {
  if (!user) return [];
  const keys = [user.uid].filter(Boolean);
  let merged = [];
  for (const key of keys) {
    try {
      const res = await backendFetch(`${BACKEND_URL}/api/vitals/${encodeURIComponent(key)}`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          merged = mergeRecordsById(merged, list, 'createdAt');
        }
      }
    } catch {
      // Ignore single lookup failure
    }
  }
  return merged;
}

export async function saveVitalEverywhere(db, user, record) {
  if (!user) return { firestoreOk: false, backendOk: false };
  const recordId = record.id || `vital_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const firestoreDoc = {
    ...record,
    id: recordId,
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
  };

  const backendPayload = {
    id: recordId,
    user_uid: user.uid || '',
    user_email: user.email || '',
    type: record.type || 'vitals',
    bmi: record.bmi ?? null,
    category: record.category ?? null,
    height: record.height ?? null,
    weight: record.weight ?? null,
    systolic: record.systolic ?? null,
    diastolic: record.diastolic ?? null,
    heart_rate: record.heartRate ?? null,
    temperature: record.temperature ?? null,
    notes: record.notes ?? null,
    created_at: nowIso,
  };

  const [fsRes, beRes] = await Promise.allSettled([
    setDoc(doc(db, 'profiles', user.uid, 'vitals', recordId), firestoreDoc, { merge: true }),
    backendFetch(`${BACKEND_URL}/api/vitals/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backendPayload),
    }).then((r) => {
      if (!r.ok) throw new Error(`Backend vital save failed (${r.status})`);
      return r.json();
    }),
  ]);

  return {
    id: recordId,
    createdAt: nowIso,
    firestoreOk: fsRes.status === 'fulfilled',
    backendOk: beRes.status === 'fulfilled',
    firestoreError: fsRes.status === 'rejected' ? fsRes.reason?.message : null,
    backendError: beRes.status === 'rejected' ? beRes.reason?.message : null,
  };
}

export async function deleteVitalEverywhere(db, user, recordId) {
  if (!user) return;
  await Promise.allSettled([
    deleteDoc(doc(db, 'profiles', user.uid, 'vitals', recordId)),
    backendFetch(`${BACKEND_URL}/api/vitals/${encodeURIComponent(recordId)}`, {
      method: 'DELETE',
    }),
  ]);
}

// ── MEDICINE REMINDERS SYNC ────────────────────────────────────────────────────
export async function fetchRemindersFromBackend(user) {
  if (!user) return [];
  const keys = [user.uid].filter(Boolean);
  let merged = [];
  for (const key of keys) {
    try {
      const res = await backendFetch(`${BACKEND_URL}/api/reminders/${encodeURIComponent(key)}`);
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list)) {
          merged = mergeRecordsById(merged, list, 'createdAt');
        }
      }
    } catch {
      // Ignore single lookup failure
    }
  }
  return merged.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
}

export async function saveReminderEverywhere(db, user, reminder) {
  if (!user) return { firestoreOk: false, backendOk: false };
  const recordId = reminder.id || `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  const firestoreDoc = {
    id: recordId,
    medicineName: reminder.medicineName,
    dosage: reminder.dosage || '',
    time: reminder.time,
    notes: reminder.notes || '',
    active: reminder.active !== false,
    createdAt: serverTimestamp(),
    createdAtMs: Date.now(),
  };

  const backendPayload = {
    id: recordId,
    user_uid: user.uid || '',
    user_email: user.email || '',
    medicine_name: reminder.medicineName,
    dosage: reminder.dosage || '',
    reminder_time: reminder.time,
    notes: reminder.notes || '',
    active: reminder.active !== false,
    created_at: nowIso,
  };

  const [fsRes, beRes] = await Promise.allSettled([
    setDoc(doc(db, 'profiles', user.uid, 'reminders', recordId), firestoreDoc, { merge: true }),
    backendFetch(`${BACKEND_URL}/api/reminders/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backendPayload),
    }).then((r) => {
      if (!r.ok) throw new Error(`Backend reminder save failed (${r.status})`);
      return r.json();
    }),
  ]);

  return {
    id: recordId,
    createdAt: nowIso,
    firestoreOk: fsRes.status === 'fulfilled',
    backendOk: beRes.status === 'fulfilled',
  };
}

export async function toggleReminderEverywhere(db, user, reminderId, active) {
  if (!user) return;
  await Promise.allSettled([
    updateDoc(doc(db, 'profiles', user.uid, 'reminders', reminderId), { active: Boolean(active) }),
    backendFetch(`${BACKEND_URL}/api/reminders/${encodeURIComponent(reminderId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: Boolean(active) }),
    }),
  ]);
}

export async function deleteReminderEverywhere(db, user, reminderId) {
  if (!user) return;
  const [firestoreResult] = await Promise.allSettled([
    deleteDoc(doc(db, 'profiles', user.uid, 'reminders', reminderId)),
    backendFetch(`${BACKEND_URL}/api/reminders/${encodeURIComponent(reminderId)}`, {
      method: 'DELETE',
    }),
  ]);
  if (firestoreResult.status === 'rejected') throw firestoreResult.reason;
}
