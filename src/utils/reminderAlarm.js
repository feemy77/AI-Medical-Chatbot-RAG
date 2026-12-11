/**
 * Medicine Reminder Alarm & Desktop Notification Engine
 * Plays an audible Web Audio alarm (mobile/app + browser) and triggers native
 * desktop notifications (laptop/browser) when a scheduled medicine time hits.
 */

let alarmInterval = null;
let activeAudioCtx = null;

function playBeepSequence() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
      activeAudioCtx = new AudioCtx();
    }
    if (activeAudioCtx.state === 'suspended') {
      activeAudioCtx.resume().catch(() => {});
    }

    const now = activeAudioCtx.currentTime;
    const notes = [880, 1046.5, 880]; // Clear medical chime cadence
    notes.forEach((freq, idx) => {
      const osc = activeAudioCtx.createOscillator();
      const gain = activeAudioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.22);
      gain.gain.setValueAtTime(0.001, now + idx * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.28, now + idx * 0.22 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.22 + 0.19);
      osc.connect(gain);
      gain.connect(activeAudioCtx.destination);
      osc.start(now + idx * 0.22);
      osc.stop(now + idx * 0.22 + 0.2);
    });
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}

export function startAlarmSound() {
  stopAlarmSound();
  playBeepSequence();
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([300, 150, 300, 150, 300]);
    } catch {
      // Ignore vibration errors
    }
  }
  alarmInterval = setInterval(() => {
    playBeepSequence();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([300, 150, 300]);
      } catch {
        // Ignore
      }
    }
  }, 2400);
}

export function stopAlarmSound() {
  if (alarmInterval) {
    clearInterval(alarmInterval);
    alarmInterval = null;
  }
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // Ignore
    }
  }
}

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission || 'default';
  }
}

export function showMedicineNotification(reminder) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;
  try {
    const title = `Medicine Reminder: ${reminder.medicineName}`;
    const details = [
      reminder.dosage ? `Dosage: ${reminder.dosage}` : null,
      `Scheduled Time: ${reminder.time}`,
      reminder.notes || null,
    ]
      .filter(Boolean)
      .join(' • ');

    const n = new Notification(title, {
      body: details || 'It is time to take your scheduled medication.',
      tag: `medassist-rem-${reminder.id}`,
      requireInteraction: true,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Ignore notification errors on unsupported WebViews
  }
}
