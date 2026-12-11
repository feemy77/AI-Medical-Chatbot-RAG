import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

// Firebase Configuration with env var support and fallbacks
const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBtvIadrWPbY0M7_jOB-RvoIPpzKELLmmU",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "ai-medical-chatbot-901c3.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "ai-medical-chatbot-901c3",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "ai-medical-chatbot-901c3.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "134396278902",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:134396278902:web:7c3750e6c8f09f33790757",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-2PXEWTWGTZ"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true,
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch {
  // Fallback if Firestore was already initialized (e.g. during Vite HMR)
  firestoreInstance = getFirestore(app);
}

export const db = firestoreInstance;
export default app;