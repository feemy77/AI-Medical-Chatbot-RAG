import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { BACKEND_URL } from './storageSync';

function keyBytes(value) {
  const bytes = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(bytes, char => char.charCodeAt(0));
}

async function subscriptionId(endpoint) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function enableWebReminderPush(db, user) {
  if (!user || !window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Background notifications are not supported on this browser.');
  }
  const response = await fetch(`${BACKEND_URL}/api/reminder-push-config`, { cache: 'no-store' });
  const config = await response.json();
  if (!response.ok || !config.available || !config.publicKey) throw new Error('Background reminders are not configured yet.');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Allow notifications to receive reminders.');
  const registration = await navigator.serviceWorker.register('/medicine-reminder-sw.js');
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.publicKey) });
  const id = await subscriptionId(subscription.endpoint);
  await setDoc(doc(db, 'profiles', user.uid, 'webPushSubscriptions', id), {
    enabled: true,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    subscription: subscription.toJSON(),
    updatedAt: new Date().toISOString(),
  });
}

export async function disableWebReminderPush(db, user) {
  if (!user || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration('/medicine-reminder-sw.js');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  const id = await subscriptionId(subscription.endpoint);
  await deleteDoc(doc(db, 'profiles', user.uid, 'webPushSubscriptions', id));
  await subscription.unsubscribe();
}
