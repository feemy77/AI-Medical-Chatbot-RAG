import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { App as CapacitorApp } from '@capacitor/app';
import { db } from '../firebase';
import { saveReminderEverywhere, deleteReminderEverywhere } from '../utils/storageSync';
import { buildReminderNotification, notificationId } from '../utils/reminderScheduler';

export default function MedicineReminders({ user }) {
  const [items, setItems] = useState([]);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [time, setTime] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [exactAllowed, setExactAllowed] = useState(true);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let listener;
    let active = true;
    const check = async () => {
      const status = await LocalNotifications.checkExactNotificationSetting();
      if (active) setExactAllowed(status.exact_alarm === 'granted');
      window.dispatchEvent(new Event('reminder-permission-changed'));
    };
    check().catch(console.error);
    CapacitorApp.addListener('appStateChange', state => { if (state.isActive) check().catch(console.error); }).then(handle => { if (active) listener = handle; else handle.remove(); });
    return () => { active = false; listener?.remove(); };
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    return onSnapshot(collection(db, 'profiles', user.uid, 'reminders'),
      snap => setItems(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.time || '').localeCompare(b.time || ''))),
      () => setMessage('Could not load reminders. Check your connection.'));
  }, [user]);

  const add = async (event) => {
    event.preventDefault();
    if (!name.trim() || !time || !user) return;
    setSaving(true);
    setMessage('');
    try {
      const id = `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const item = { id, medicineName: name.trim(), dosage: dosage.trim(), time, active: true };
      const saved = await saveReminderEverywhere(db, user, item);
      if (!saved.firestoreOk) throw new Error('Could not save reminder. Please check your connection.');
      setName(''); setDosage(''); setTime('');
      if (Capacitor.isNativePlatform()) {
        const permission = await LocalNotifications.requestPermissions();
        if (permission.display !== 'granted') { setMessage('Reminder saved. Enable notifications in Android settings to receive alerts.'); return; }
        await LocalNotifications.schedule({ notifications: [buildReminderNotification(user.uid, item)] });
        window.dispatchEvent(new Event('reminder-permission-changed'));
        const exact = await LocalNotifications.checkExactNotificationSetting();
        setExactAllowed(exact.exact_alarm === 'granted');
        setMessage(exact.exact_alarm === 'granted' ? 'Reminder saved and daily notification scheduled on this device.' : 'Reminder saved. Allow exact alarms for more accurate timing.');
      } else {
        const permission = 'Notification' in window ? await Notification.requestPermission() : 'unsupported';
        setMessage(permission === 'granted' ? 'Reminder saved. Keep this website open to receive browser alerts.' : 'Reminder saved. Allow browser notifications to receive alerts while this website is open.');
      }
    } catch (error) { setMessage(error.message || 'Could not set up the reminder.'); }
    finally { setSaving(false); }
  };

  const remove = async (id) => {
    try {
      await deleteReminderEverywhere(db, user, id);
      if (Capacitor.isNativePlatform()) await LocalNotifications.cancel({ notifications: [{ id: notificationId(`${user.uid}:${id}`) }, { id: notificationId(id) }] });
    } catch { setMessage('Could not remove the reminder. Try again.'); }
  };

  return <section className="card" style={{ padding: '24px', marginTop: '24px' }}>
    <h3 style={{ margin: '0 0 8px' }}>Medicine Reminders</h3>
    <p style={{ color: 'var(--text-tertiary)', fontSize: '0.8125rem' }}>Set a daily reminder for medicines you already take.</p>
    <form onSubmit={add} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', margin: '16px 0' }}>
      <input className="input" aria-label="Medicine name" placeholder="Medicine name" value={name} onChange={e => setName(e.target.value)} required style={{ flex: '1 1 160px', minWidth: 0 }} />
      <input className="input" aria-label="Dosage" placeholder="Dosage (optional)" value={dosage} onChange={e => setDosage(e.target.value)} style={{ flex: '1 1 140px', minWidth: 0 }} />
      <input className="input" aria-label="Reminder time" type="time" value={time} onChange={e => setTime(e.target.value)} required style={{ flex: '1 1 120px', minWidth: 0 }} />
      <button className="btn-primary" disabled={saving} type="submit">{saving ? 'Saving...' : 'Add reminder'}</button>
    </form>
    {message && <p role="status" style={{ fontSize: '0.8125rem' }}>{message}</p>}
    {Capacitor.isNativePlatform() && !exactAllowed && <button className="btn-secondary" type="button" onClick={() => LocalNotifications.changeExactNotificationSetting().catch(() => setMessage('Enable alarms and reminders in Android settings.'))}>Enable exact reminder times</button>}
    {items.length === 0 ? <p style={{ color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>No reminders yet.</p> : items.map(item => <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '12px 0', borderTop: '1px solid var(--border-light)' }}><span>{item.medicineName}{item.dosage ? ` — ${item.dosage}` : ''} · {item.time}{item.active === false ? ' (paused)' : ''}</span><button className="btn-secondary" onClick={() => remove(item.id)} aria-label={`Delete ${item.medicineName} reminder`}>Delete</button></div>)}
    <p style={{ color: 'var(--text-tertiary)', fontSize: '0.75rem', marginBottom: 0 }}>{Capacitor.isNativePlatform() ? 'Notifications must be enabled on this device.' : 'Browser alerts require this website to remain open.'}</p>
  </section>;
}
