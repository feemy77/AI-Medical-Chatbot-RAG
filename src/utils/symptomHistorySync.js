import { doc, runTransaction } from 'firebase/firestore';

export const MAX_SYNCED_SUMMARIES = 20;
export const historyRef = (db, uid) => doc(db, 'profiles', uid, 'privateData', 'symptomHistory');

// A single document and transaction make updates atomic across multiple devices.
export function updateHistoryEntries(existing, action) {
  const items = Array.isArray(existing) ? existing.filter(item => item && typeof item.id === 'string') : [];
  if (action.type === 'delete') return items.filter(item => item.id !== action.id);
  if (action.type !== 'save' || !action.entry?.id) throw new Error('Invalid history update');
  // Transaction commit order, not the device clock, determines the oldest entry.
  return [action.entry, ...items.filter(item => item.id !== action.entry.id)].slice(0, MAX_SYNCED_SUMMARIES);
}

export async function changeSyncedHistory(db, uid, action) {
  const reference = historyRef(db, uid);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(reference);
    const summaries = updateHistoryEntries(snapshot.exists() ? snapshot.data().summaries : [], action);
    transaction.set(reference, { version: 1, summaries });
  });
}
