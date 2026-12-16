package com.aimedical.chatbot;

import java.util.Calendar;

/** Calculates local-calendar reminder times, including the next day's dose. */
final class ReminderTime {
    private ReminderTime() {}

    static long next(long nowMillis, int hour, int minute, boolean markedToday, boolean alreadyDelivered) {
        Calendar now = Calendar.getInstance();
        now.setTimeInMillis(nowMillis);
        Calendar due = (Calendar) now.clone();
        due.set(Calendar.HOUR_OF_DAY, hour);
        due.set(Calendar.MINUTE, minute);
        due.set(Calendar.SECOND, 0);
        due.set(Calendar.MILLISECOND, 0);
        if (markedToday) {
            due.add(Calendar.DAY_OF_YEAR, 1);
            return due.getTimeInMillis();
        }
        if (due.getTimeInMillis() > nowMillis) return due.getTimeInMillis();
        if (!alreadyDelivered) return nowMillis + 1000;
        long elapsed = nowMillis - due.getTimeInMillis();
        long next = due.getTimeInMillis() + (elapsed / 1800000L + 1) * 1800000L;
        Calendar nextDay = (Calendar) due.clone();
        nextDay.add(Calendar.DAY_OF_YEAR, 1);
        nextDay.set(Calendar.HOUR_OF_DAY, 0);
        nextDay.set(Calendar.MINUTE, 0);
        if (next >= nextDay.getTimeInMillis()) {
            due.add(Calendar.DAY_OF_YEAR, 1);
            return due.getTimeInMillis();
        }
        return next;
    }
}
