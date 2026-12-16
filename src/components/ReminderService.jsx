import { useEffect, useRef } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import { cancelManagedReminders } from '../utils/reminderScheduler';
import { dueReminderSlot } from '../utils/reminderFollowUp';
import { BACKEND_URL } from '../utils/storageSync';

const MedicineAlarm = registerPlugin('MedicineAlarm');

export default function ReminderService() {
  const { currentUser, loading } = useAuth();
  const lastUser = useRef(null);
  const nativeQueue = useRef(Promise.resolve());
  useEffect(() => {
    if (loading) return undefined;
    if (!currentUser) {
      if (lastUser.current && Capacitor.isNativePlatform()) {
        nativeQueue.current = nativeQueue.current.then(() => Promise.all([cancelManagedReminders(), MedicineAlarm.clear()])).catch(console.error);
      }
      lastUser.current = null;
      return undefined;
    }
    lastUser.current = currentUser.uid;
    if (Capacitor.isNativePlatform()) {
      nativeQueue.current = nativeQueue.current.then(async () => {
        const token = await currentUser.getIdToken();
        const response = await fetch(`${BACKEND_URL}/api/reminder-native-session`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
        });
        if (!response.ok) throw new Error('Native reminder sync is unavailable.');
        const session = await response.json();
        await MedicineAlarm.signIn({ token: session.token, uid: currentUser.uid });
      }).catch(console.error);
    }
    let items = [];
    let history = [];
    let historyReady = false;
    let itemsReady = false;
    let authoritative = false;
    let alive = true;
    const sync = () => {
      if (!alive || !Capacitor.isNativePlatform() || !itemsReady || !historyReady) return;
      // An empty cache cannot prove that existing device alarms were deleted.
      if (!authoritative && !items.length) return;
      const reminders = items.map(({ id, time, active }) => ({ id, time, active: active !== false }));
      const statuses = history.map(({ reminderId, date, status }) => ({ reminderId, date, status }));
      nativeQueue.current = nativeQueue.current.then(async () => {
        if (!alive) return;
        await MedicineAlarm.sync({ uid: currentUser.uid, reminders, history: statuses });
        // Remove old plugin alarms only after the new scheduler is installed.
        await cancelManagedReminders();
      }).catch(console.error);
    };
    const unsubscribe = onSnapshot(collection(db, 'profiles', currentUser.uid, 'reminders'), { includeMetadataChanges: true }, snapshot => {
      items = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      itemsReady = true;
      authoritative = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
      sync();
    }, console.error);
    const unsubscribeHistory = onSnapshot(collection(db, 'profiles', currentUser.uid, 'reminderHistory'), { includeMetadataChanges: true }, snapshot => {
      history = snapshot.docs.map(record => record.data());
      historyReady = true;
      sync();
    }, error => { historyReady = false; console.error(error); });
    window.addEventListener('reminder-permission-changed', sync);
    const shown = new Set();
    const timer = window.setInterval(() => {
      if (Capacitor.isNativePlatform() || !historyReady) return;
      const now = new Date();
      for (const item of items) {
        const due = dueReminderSlot(item, history, now);
        const key = due && `${item.id}-${due.day}-${due.slot}`;
        if (due && !shown.has(key) && 'Notification' in window && Notification.permission === 'granted') {
          shown.add(key);
          try { new Notification('Medicine reminder', { body: `${item.medicineName}${item.dosage ? ` — ${item.dosage}` : ''}. Mark taken or skipped in the app.`, tag: key }); } catch (error) { console.error(error); }
        }
      }
    }, 15000);
    return () => { alive = false; unsubscribe(); unsubscribeHistory(); window.removeEventListener('reminder-permission-changed', sync); clearInterval(timer); };
  }, [currentUser, loading]);
  return null;
}
