import { useEffect, useState } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { App as CapacitorApp } from '@capacitor/app';
import { db } from '../firebase';
import { saveReminderEverywhere, deleteReminderEverywhere } from '../utils/storageSync';
import { notificationId } from '../utils/reminderScheduler';
import { localReminderDate, reminderHistoryId } from '../utils/reminderHistory';
import { disableWebReminderPush, enableWebReminderPush } from '../utils/webReminderPush';

export default function MedicineReminders({ user }) {
  const [items, setItems] = useState([]);
  const [name, setName] = useState('');
  const [dosage, setDosage] = useState('');
  const [time, setTime] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [exactAllowed, setExactAllowed] = useState(true);
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [today, setToday] = useState(() => localReminderDate());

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

  useEffect(() => {
    const timer = window.setInterval(() => setToday(localReminderDate()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    setHistory([]); setHistoryError('');
    const records = query(collection(db, 'profiles', user.uid, 'reminderHistory'), orderBy('date', 'desc'), limit(100));
    return onSnapshot(records, { includeMetadataChanges: true }, snap => {
      setHistory(snap.docs.map(record => ({ id: record.id, ...record.data(), pending: record.metadata.hasPendingWrites })).sort((a, b) => b.date.localeCompare(a.date) || (b.recordedAt || '').localeCompare(a.recordedAt || '')));
      setHistoryError('');
    }, () => setHistoryError('Could not load reminder history. Check your connection.'));
  }, [user]);

  const markReminder = (item, status) => {
    if (!user || !['taken', 'skipped'].includes(status)) return;
    const date = localReminderDate();
    setToday(date); setHistoryError('');
    const entry = { reminderId:item.id, medicineName:item.medicineName, dosage:item.dosage || '', time:item.time, date, status, recordedAt:new Date().toISOString(), updatedAt:serverTimestamp() };
    // One status per reminder per local calendar day; selecting again updates it.
    setDoc(doc(db, 'profiles', user.uid, 'reminderHistory', reminderHistoryId(item.id, date)), entry)
      .catch(() => setHistoryError('Could not save this status. Check your connection and try again.'));
  };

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
    {!Capacitor.isNativePlatform() && <p className="reminder-muted">While this website is open, unmarked reminders repeat every 30 minutes for the rest of the day. Mark Taken or Skipped to stop today's follow-ups.</p>}
    <form onSubmit={add} style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', margin: '16px 0' }}>
      <input className="input" aria-label="Medicine name" placeholder="Medicine name" value={name} onChange={e => setName(e.target.value)} required style={{ flex: '1 1 160px', minWidth: 0 }} />
      <input className="input" aria-label="Dosage" placeholder="Dosage (optional)" value={dosage} onChange={e => setDosage(e.target.value)} style={{ flex: '1 1 140px', minWidth: 0 }} />
      <input className="input" aria-label="Reminder time" type="time" value={time} onChange={e => setTime(e.target.value)} required style={{ flex: '1 1 120px', minWidth: 0 }} />
      <button className="btn-primary" disabled={saving} type="submit">{saving ? 'Saving...' : 'Add reminder'}</button>
    </form>
    {message && <p role="status" style={{ fontSize: '0.8125rem' }}>{message}</p>}
    {!Capacitor.isNativePlatform() && <button className="btn-secondary" type="button" onClick={() => enableWebReminderPush(db, user).then(() => setMessage('This browser is registered for background reminders.')).catch(error => setMessage(error.message || 'Could not enable background reminders.'))}>Enable background reminders</button>}
    {!Capacitor.isNativePlatform() && <button className="btn-secondary" type="button" onClick={() => disableWebReminderPush(db, user).then(() => setMessage('Background reminders are disabled on this browser.')).catch(() => setMessage('Could not disable background reminders. Check your connection.'))}>Disable background reminders</button>}
    {Capacitor.isNativePlatform() && !exactAllowed && <button className="btn-secondary" type="button" onClick={() => LocalNotifications.changeExactNotificationSetting().catch(() => setMessage('Enable alarms and reminders in Android settings.'))}>Enable exact reminder times</button>}
    <div className="reminder-list">
      {items.length === 0 ? <p className="reminder-muted">No reminders yet.</p> : items.map(item => {
        const current = history.find(entry => entry.reminderId === item.id && entry.date === today);
        return <div className="reminder-item" key={item.id}>
          <div className="reminder-item-info"><strong>{item.medicineName}</strong><span>{item.dosage ? `${item.dosage} · ` : ''}{item.time}{item.active === false ? ' · paused' : ''}</span><small>{current ? `Today: ${current.status === 'taken' ? 'Taken' : 'Skipped'}${current.pending ? ' · syncing' : ''}` : 'Not marked today'}</small></div>
          <div className="reminder-item-actions"><button type="button" className={current?.status === 'taken' ? 'btn-primary' : 'btn-secondary'} aria-pressed={current?.status === 'taken'} onClick={() => markReminder(item, 'taken')}>Taken</button><button type="button" className={current?.status === 'skipped' ? 'btn-primary' : 'btn-secondary'} aria-pressed={current?.status === 'skipped'} onClick={() => markReminder(item, 'skipped')}>Skipped</button><button type="button" className="btn-secondary" onClick={() => remove(item.id)} aria-label={`Delete ${item.medicineName} reminder`}>Delete</button></div>
        </div>;
      })}
    </div>
    <section className="reminder-history" aria-labelledby="reminder-history-title"><h4 id="reminder-history-title">Reminder history</h4><p className="reminder-muted">One status per reminder each day. Tap again to change today’s status.</p>
      {historyError && <p role="alert" className="reminder-error">{historyError}</p>}
      {history.length === 0 ? <p className="reminder-muted">No history yet.</p> : <ul>{history.map(entry => <li key={entry.id}><div><strong>{entry.medicineName}</strong><span>{entry.date} · {entry.time}{entry.dosage ? ` · ${entry.dosage}` : ''}{entry.pending ? ' · syncing' : ''}</span></div><span className={`reminder-status reminder-status-${entry.status}`}>{entry.status === 'taken' ? 'Taken' : 'Skipped'}</span></li>)}</ul>}
      {history.length >= 100 && <p className="reminder-muted">Showing the latest 100 entries.</p>}
    </section>
    <p style={{ color: 'var(--text-tertiary)', fontSize: '0.75rem', marginBottom: 0 }}>{Capacitor.isNativePlatform() ? 'Notifications must be enabled on this device.' : 'Browser alerts require this website to remain open.'}</p>
  </section>;
}
