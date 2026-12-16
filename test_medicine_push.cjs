const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function worker() {
  const handlers = {};
  const shown = [];
  const opened = [];
  const self = {
    location: { origin: 'https://example.test' },
    addEventListener: (type, fn) => { handlers[type] = fn; },
    registration: { showNotification: async (...args) => shown.push(args) },
    clients: { matchAll: async () => [], openWindow: async url => opened.push(url) },
  };
  vm.runInNewContext(fs.readFileSync('public/medicine-reminder-sw.js', 'utf8'), { self, URL });
  return { handlers, shown, opened };
}

test('push shows a generic notice without exposing its payload', async () => {
  const { handlers, shown } = worker();
  let pending;
  handlers.push({ data: { text: () => 'private health data' }, waitUntil: promise => { pending = promise; } });
  await pending;
  assert.equal(shown[0][0], 'Medicine reminder');
  assert.equal(shown[0][1].body, 'Open MedAssist to review your reminder.');
  assert.ok(!JSON.stringify(shown).includes('private health data'));
});

test('click opens the reminder dashboard', async () => {
  const { handlers, opened } = worker();
  let pending;
  let closed = false;
  handlers.notificationclick({ notification: { close: () => { closed = true; } }, waitUntil: promise => { pending = promise; } });
  await pending;
  assert.equal(closed, true);
  assert.equal(opened[0], 'https://example.test/dashboard');
});
