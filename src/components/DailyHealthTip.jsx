import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { notificationId } from '../utils/reminderScheduler';

const tips = [
  { title: 'Make water your companion', text: 'Drink fluids regularly throughout the day. Your needs vary; follow any fluid limit you have been given.', source: 'NHS', url: 'https://www.nhs.uk/live-well/eat-well/food-guidelines-and-food-labels/water-drinks-nutrition/' },
  { title: 'Add some colour to your plate', text: 'Enjoy a variety of fruits and vegetables as part of your meals today.', source: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet' },
  { title: 'Move in a way that feels good', text: 'A walk or other activity you enjoy can be a helpful part of your day. Start at a comfortable pace.', source: 'WHO', url: 'https://www.who.int/initiatives/behealthy/physical-activity' },
  { title: 'Choose whole foods more often', text: 'Try adding whole grains, beans or lentils to a meal today.', source: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet' },
  { title: 'Take a break from sitting', text: 'If you have been sitting for a while, take a short movement break when you can.', source: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/physical-activity' },
  { title: 'Keep salt in mind', text: 'Try flavouring food with herbs and spices and use less salt when cooking.', source: 'WHO', url: 'https://www.who.int/news-room/fact-sheets/detail/healthy-diet' },
  { title: 'Choose a less sugary drink', text: 'Water is a good everyday choice. Try swapping a sugary drink for water when you can.', source: 'NHS', url: 'https://www.nhs.uk/live-well/eat-well/food-guidelines-and-food-labels/water-drinks-nutrition/' },
];

function dateKey(date) { return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`; }
function tipFor(date) {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  return tips[((day % tips.length) + tips.length) % tips.length];
}
const preferenceKey = userId => `daily-health-tip-enabled:${userId}`;

async function cancelTips() {
  const { notifications } = await LocalNotifications.getPending();
  const managed = notifications.filter(item => item.extra?.kind === 'daily-health-tip');
  if (managed.length) await LocalNotifications.cancel({ notifications: managed.map(({ id }) => ({ id })) });
}

async function scheduleTips(userId) {
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') throw new Error('Allow notifications in Android settings to receive daily tips.');
  const { notifications: pending } = await LocalNotifications.getPending();
  const occupied = new Set(pending.filter(item => item.extra?.kind !== 'daily-health-tip').map(item => item.id));
  const now = new Date();
  const scheduled = [];
  for (let offset = 0; offset < 30; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 9, 0, 0);
    if (day <= now) continue;
    const tip = tipFor(day);
    let id = notificationId(`health-tip:${userId}:${dateKey(day)}`);
    while (occupied.has(id)) id = id === 2147483647 ? 1 : id + 1;
    occupied.add(id);
    scheduled.push({ id, title: `Daily health tip: ${tip.title}`, body: tip.text, schedule: { at: day, allowWhileIdle: true }, extra: { kind: 'daily-health-tip', userId } });
  }
  await cancelTips();
  if (scheduled.length) await LocalNotifications.schedule({ notifications: scheduled });
}

export default function DailyHealthTip({ userId }) {
  const [now, setNow] = useState(() => new Date());
  const [enabled, setEnabled] = useState(() => !!userId && localStorage.getItem(preferenceKey(userId)) === 'true');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const tip = tipFor(now);

  useEffect(() => {
    setEnabled(!!userId && localStorage.getItem(preferenceKey(userId)) === 'true');
    if (userId && localStorage.getItem(preferenceKey(userId)) === 'true' && Capacitor.isNativePlatform()) {
      scheduleTips(userId).catch(error => setMessage(error.message || 'Could not schedule daily tips.'));
    }
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, [userId]);

  useEffect(() => {
    if (!enabled || Capacitor.isNativePlatform() || !userId) return undefined;
    const check = () => {
      const date = new Date();
      const key = `${preferenceKey(userId)}:shown:${dateKey(date)}`;
      if (date.getHours() === 9 && date.getMinutes() < 2 && localStorage.getItem(key) !== 'true' && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification('Daily health tip', { body: tipFor(date).text, tag: key }); localStorage.setItem(key, 'true'); } catch { /* Some browsers do not support direct notifications. */ }
      }
    };
    check();
    const timer = window.setInterval(check, 30000);
    return () => window.clearInterval(timer);
  }, [enabled, userId]);

  const toggle = async () => {
    if (!userId || busy) return;
    setBusy(true); setMessage('');
    try {
      if (enabled) {
        if (Capacitor.isNativePlatform()) await cancelTips();
        localStorage.removeItem(preferenceKey(userId)); setEnabled(false); setMessage('Daily tip notifications are off.');
      } else {
        if (Capacitor.isNativePlatform()) {
          const permission = await LocalNotifications.requestPermissions();
          if (permission.display !== 'granted') throw new Error('Allow notifications in Android settings to receive daily tips.');
          await scheduleTips(userId);
        } else {
          if (!('Notification' in window)) throw new Error('This browser does not support notifications.');
          if (await Notification.requestPermission() !== 'granted') throw new Error('Allow notifications in your browser settings to receive daily tips.');
        }
        localStorage.setItem(preferenceKey(userId), 'true'); setEnabled(true);
        setMessage(Capacitor.isNativePlatform() ? 'Daily tips scheduled for 9:00 AM. Open your dashboard occasionally to keep them scheduled.' : 'Daily tips are on. Keep this dashboard open at 9:00 AM to receive browser alerts.');
      }
    } catch (error) { setMessage(error.message || 'Could not update notifications. Please try again.'); }
    finally { setBusy(false); }
  };

  return <section className="daily-tip" aria-labelledby="daily-tip-title">
    <div className="daily-tip-label"><span className="daily-tip-icon" aria-hidden="true">✦</span> A LITTLE CARE, EVERY DAY</div>
    <div className="daily-tip-content"><div><span className="daily-tip-kicker">TODAY'S HEALTH TIP</span><h2 id="daily-tip-title">{tip.title}</h2><p>{tip.text}</p><a href={tip.url} target="_blank" rel="noreferrer">Read more from {tip.source} ↗</a></div>
      <div className="daily-tip-actions"><button type="button" className="daily-tip-button" onClick={toggle} disabled={busy} aria-pressed={enabled}>{busy ? 'Updating…' : enabled ? 'Turn off daily alerts' : 'Enable daily alerts'}</button><small>{enabled ? 'Daily alert · 9:00 AM' : 'Optional daily alert · 9:00 AM'}</small></div>
    </div>
    {message && <p className="daily-tip-message" role="status">{message}</p>}
  </section>;
}
