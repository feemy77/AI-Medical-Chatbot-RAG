// Use the device's calendar day so a daily reminder is marked for the day the user sees.
export function localReminderDate(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function reminderHistoryId(reminderId, date) {
  return `${reminderId}_${date}`;
}
