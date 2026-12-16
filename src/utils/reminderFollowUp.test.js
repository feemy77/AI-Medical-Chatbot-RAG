import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueReminderSlot } from './reminderFollowUp.js';

const reminder = { id: 'example', time: '09:00', active: true };
const at = (hour, minute, day = 16) => new Date(2026, 11, day, hour, minute);

test('reminders repeat in half-hour slots after the scheduled time', () => {
  assert.equal(dueReminderSlot(reminder, [], at(8, 59)), null);
  assert.equal(dueReminderSlot(reminder, [], at(9, 0)).slot, 0);
  assert.equal(dueReminderSlot(reminder, [], at(9, 29)).slot, 0);
  assert.equal(dueReminderSlot(reminder, [], at(9, 30)).slot, 1);
  assert.equal(dueReminderSlot(reminder, [], at(10, 0)).slot, 2);
});

test('taken and skipped stop only the matching reminder and day', () => {
  for (const status of ['taken', 'skipped']) {
    const history = [{ reminderId: 'example', date: '2026-12-16', status }];
    assert.equal(dueReminderSlot(reminder, history, at(10, 0)), null);
    assert.equal(dueReminderSlot(reminder, history, at(9, 0, 17)).slot, 0);
    assert.equal(dueReminderSlot({ ...reminder, id: 'another' }, history, at(10, 0)).slot, 2);
  }
});

test('invalid and paused reminders never notify', () => {
  assert.equal(dueReminderSlot({ ...reminder, active: false }, [], at(10, 0)), null);
  assert.equal(dueReminderSlot({ ...reminder, time: '25:99' }, [], at(10, 0)), null);
});
