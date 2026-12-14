import { useEffect, useRef } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import { cancelManagedReminders, reconcileReminders } from '../utils/reminderScheduler';

export default function ReminderService() {
  const { currentUser, loading } = useAuth();
  const lastUser = useRef(null);
  useEffect(() => {
    if (loading) return undefined;
    if (!currentUser) {
      if (lastUser.current && Capacitor.isNativePlatform()) cancelManagedReminders().catch(console.error);
      lastUser.current = null;
      return undefined;
    }
    lastUser.current = currentUser.uid;
    let items = [];
    let authoritative = false;
    let alive = true;
    const sync = () => {
      if (alive && Capacitor.isNativePlatform()) reconcileReminders(currentUser.uid, items, authoritative).catch(console.error);
    };
    const unsubscribe = onSnapshot(collection(db, 'profiles', currentUser.uid, 'reminders'), { includeMetadataChanges: true }, snapshot => {
      items = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      authoritative = !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites;
      sync();
    }, console.error);
    window.addEventListener('reminder-permission-changed', sync);
    const shown = new Set();
    const timer = window.setInterval(() => {
      if (Capacitor.isNativePlatform()) return;
      const now = new Date();
      const minute = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      for (const item of items) {
        const key = `${item.id}-${now.toDateString()}-${minute}`;
        if (item.active !== false && item.time === minute && !shown.has(key) && 'Notification' in window && Notification.permission === 'granted') {
          shown.add(key);
          try { new Notification('Medicine reminder', { body: `${item.medicineName}${item.dosage ? ` — ${item.dosage}` : ''}`, tag: key }); } catch (error) { console.error(error); }
        }
      }
    }, 15000);
    return () => { alive = false; unsubscribe(); window.removeEventListener('reminder-permission-changed', sync); clearInterval(timer); };
  }, [currentUser, loading]);
  return null;
}
