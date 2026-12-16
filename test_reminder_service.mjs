import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dueSlot, verifySignature } from './api/reminder.js';

test('reminders use local day and 30-minute intervals', () => {
  assert.deepEqual(dueSlot('09:00','Asia/Karachi',new Date('2026-12-16T04:30:00Z')), {day:'2026-12-16',slot:1});
  assert.equal(dueSlot('09:00','Asia/Karachi',new Date('2026-12-16T03:30:00Z')),null);
  assert.equal(dueSlot('25:00','Asia/Karachi'),null);
  assert.equal(dueSlot('09:00','bad/timezone'),null);
});
test('signature checks payload, destination, expiry and key', () => {
  const body=Buffer.from('{}'), url='https://example.test/api/reminder-tick', enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
  const header=enc({alg:'HS256'}), claims=enc({iss:'Upstash',sub:url,nbf:90,exp:200,body:crypto.createHash('sha256').update(body).digest('base64url')});
  const signature=crypto.createHmac('sha256','secret').update(`${header}.${claims}`).digest('base64url');
  const token=`${header}.${claims}.${signature}`;
  assert.equal(verifySignature(token,body,['secret'],url,100),true);
  assert.equal(verifySignature(token,Buffer.from('bad'),['secret'],url,100),false);
  assert.equal(verifySignature(token,body,['other'],url,100),false);
  assert.equal(verifySignature(token,body,['secret'],url,201),false);
  assert.equal(verifySignature(token,body,['secret'],'https://evil.test',100),false);
});
