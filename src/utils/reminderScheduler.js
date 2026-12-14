import { LocalNotifications } from '@capacitor/local-notifications';

export function notificationId(id) {
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  return (hash & 0x7fffffff) || 1;
}

export function buildReminderNotification(userId, reminder) {
  const match = /^(\d{2}):(\d{2})$/.exec(reminder.time || '');
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || !reminder.id || reminder.active === false) return null;
  return {
    id: notificationId(`${userId}:${reminder.id}`),
    title: 'Medicine reminder',
    body: `${reminder.medicineName}${reminder.dosage ? ` — ${reminder.dosage}` : ''}`,
    extra: { kind: 'medicine-reminder', userId, reminderId: reminder.id, time: reminder.time, name: reminder.medicineName, dosage: reminder.dosage || '', version: 2 },
    schedule: { on: { hour: Number(match[1]), minute: Number(match[2]), second: 0 }, allowWhileIdle: true },
  };
}

export async function reconcileReminders(userId, reminders, removeStale = true) {
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') return false;
  const desired = reminders.map(item => buildReminderNotification(userId, item)).filter(Boolean);
  const exact = await LocalNotifications.checkExactNotificationSetting();
  for (const notification of desired) notification.extra.exact = exact.exact_alarm === 'granted';
  const { notifications: pending } = await LocalNotifications.getPending();
  const managed = pending.filter(n => n.extra?.kind === 'medicine-reminder');
  const desiredById = new Map(desired.map(n => [n.id, n]));
  const legacyIds = new Set(reminders.map(item => notificationId(item.id)));
  const stale = pending.filter(n => (n.extra?.kind === 'medicine-reminder' && (n.extra.userId !== userId || (removeStale && !desiredById.has(n.id)))) || (!n.extra?.kind && legacyIds.has(n.id)));
  if (stale.length) await LocalNotifications.cancel({ notifications: stale.map(({ id }) => ({ id })) });
  const changed = desired.filter(n => {
    const old = managed.find(p => p.id === n.id);
    return !old || old.extra?.time !== n.extra.time || old.extra?.name !== n.extra.name || old.extra?.dosage !== n.extra.dosage || old.extra?.exact !== n.extra.exact || old.extra?.version !== n.extra.version;
  });
  if (changed.length) await LocalNotifications.schedule({ notifications: changed });
  return true;
}

export async function cancelManagedReminders() {
  const { notifications } = await LocalNotifications.getPending();
  const managed = notifications.filter(n => n.extra?.kind === 'medicine-reminder');
  if (managed.length) await LocalNotifications.cancel({ notifications: managed.map(({ id }) => ({ id })) });
}
