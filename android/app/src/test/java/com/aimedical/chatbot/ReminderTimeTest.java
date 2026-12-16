package com.aimedical.chatbot;

import static org.junit.Assert.*;
import java.util.Calendar;
import org.junit.Test;

public class ReminderTimeTest {
    private long at(int day, int hour, int minute) {
        Calendar value = Calendar.getInstance();
        value.set(2026, Calendar.DECEMBER, day, hour, minute, 0);
        value.set(Calendar.MILLISECOND, 0);
        return value.getTimeInMillis();
    }
    @Test public void followsHalfHourSlots() {
        assertEquals(at(16, 9, 0), ReminderTime.next(at(16, 8, 0), 9, 0, false, false));
        assertEquals(at(16, 9, 30), ReminderTime.next(at(16, 9, 0), 9, 0, false, true));
        assertEquals(at(16, 10, 0), ReminderTime.next(at(16, 9, 31), 9, 0, false, true));
    }
    @Test public void markingStopsTodayButNotTomorrow() {
        assertEquals(at(17, 9, 0), ReminderTime.next(at(16, 10, 0), 9, 0, true, true));
        assertEquals(at(17, 23, 30), ReminderTime.next(at(16, 23, 45), 23, 30, false, true));
    }
}
