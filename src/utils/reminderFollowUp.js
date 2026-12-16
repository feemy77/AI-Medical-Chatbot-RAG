import { localReminderDate } from './reminderHistory.js';

// A status belongs to a local calendar day; never carry it over to tomorrow.
export function dueReminderSlot(reminder, history, now = new Date()) {
  const match = /^(\d{2}):(\d{2})$/.exec(reminder.time || '');
  if (!reminder.id || reminder.active === false || !match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const day = localReminderDate(now);
  if (history.some(entry => entry.reminderId === reminder.id && entry.date === day && ['taken', 'skipped'].includes(entry.status))) return null;
  const elapsed = now.getHours() * 60 + now.getMinutes() - (hour * 60 + minute);
  if (elapsed < 0) return null;
  return { day, slot: Math.floor(elapsed / 30) };
}
