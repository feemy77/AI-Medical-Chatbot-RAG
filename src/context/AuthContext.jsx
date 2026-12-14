import React, { createContext, useContext, useState, useEffect } from 'react';
import { auth, db } from '../firebase';
import { IconLogo } from '../components/Icons';
import {
  onAuthStateChanged,
  signOut as firebaseSignOut
} from 'firebase/auth';
import {
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore';
import {
  saveProfileToBackend,
  fetchProfileFromBackend,
  writeLocalCache,
  readLocalCache
} from '../utils/storageSync';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [userProfile, setUserProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubscribeSnapshot = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);

      if (user) {
        localStorage.setItem('aiMedicalLoggedIn', 'true');
        localStorage.setItem('aiMedicalUserEmail', user.email || '');

        // Hydrate immediately from backend SQLite / localStorage cache while Firestore connects
        const cachedOrBackend = readLocalCache(user, 'profile', null);
        if (cachedOrBackend) {
          setUserProfile(cachedOrBackend);
          if (cachedOrBackend.name) localStorage.setItem('aiMedicalUserName', cachedOrBackend.name);
          if (cachedOrBackend.allergies) localStorage.setItem(`aiMedical_Allergies_${user.email}`, cachedOrBackend.allergies);
        }

        // Release the screen using cached or basic account data; sync continues in the background.
        if (!cachedOrBackend) setUserProfile({ uid: user.uid, name: user.displayName || 'Patient', email: user.email, allergies: 'None' });
        setLoading(false);
        fetchProfileFromBackend(user).then(profile => {
          if (auth.currentUser?.uid === user.uid && profile) setUserProfile(previous => previous?.name && previous.name !== 'Patient' ? previous : profile);
        }).catch(() => {});
        const profileRef = doc(db, 'profiles', user.uid);

        // Real-time listener for user's profile document
        unsubscribeSnapshot = onSnapshot(profileRef, async (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data();
            setUserProfile(data);
            if (data.name) localStorage.setItem('aiMedicalUserName', data.name);
            if (data.allergies) localStorage.setItem(`aiMedical_Allergies_${user.email}`, data.allergies);
            writeLocalCache(user, 'profile', data);
            saveProfileToBackend(user, data).catch(() => {});
          } else {
            // Check if backend SQLite already has profile before creating defaults
            const fallback = cachedOrBackend || {
              uid: user.uid,
              name: user.displayName || localStorage.getItem('aiMedicalUserName') || 'Patient',
              email: user.email,
              profilePic: user.photoURL || null,
              age: '',
              gender: '',
              bloodGroup: '',
              allergies: 'None',
            };
            const initialProfile = {
              ...fallback,
              uid: user.uid,
              email: user.email,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            try {
              await setDoc(profileRef, initialProfile, { merge: true });
            } catch (e) {
              console.warn('Firestore initial profile write error:', e);
            }
            saveProfileToBackend(user, fallback).catch(() => {});
            setUserProfile(fallback);
          }
          setLoading(false);
        }, (error) => {
          console.warn('Firestore profile snapshot error:', error);
          if (!cachedOrBackend) {
            setUserProfile({
              uid: user.uid,
              name: user.displayName || 'Patient',
              email: user.email,
              profilePic: user.photoURL || null,
              age: '',
              gender: '',
              bloodGroup: '',
              allergies: 'None',
            });
          }
          setLoading(false);
        });
      } else {
        if (unsubscribeSnapshot) {
          unsubscribeSnapshot();
          unsubscribeSnapshot = null;
        }
        setUserProfile(null);
        localStorage.removeItem('aiMedicalLoggedIn');
        setLoading(false);
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeSnapshot) unsubscribeSnapshot();
    };
  }, []);

  // Update profile fields in both Firestore and Backend SQLite
  const updateUserProfile = async (fieldsToUpdate) => {
    if (!currentUser) throw new Error('No authenticated user found.');
    const profileRef = doc(db, 'profiles', currentUser.uid);
    const mergedProfile = {
      ...(userProfile || {}),
      ...fieldsToUpdate,
      uid: currentUser.uid,
      email: currentUser.email,
    };

    const [fsRes, beRes] = await Promise.allSettled([
      setDoc(profileRef, { ...mergedProfile, updatedAt: serverTimestamp() }, { merge: true }),
      saveProfileToBackend(currentUser, mergedProfile),
    ]);

    if (fsRes.status === 'rejected' && beRes.status === 'rejected') {
      throw fsRes.reason || beRes.reason || new Error('Failed to save profile.');
    }

    setUserProfile(mergedProfile);
    if (mergedProfile.name) localStorage.setItem('aiMedicalUserName', mergedProfile.name);
    if (mergedProfile.allergies) localStorage.setItem(`aiMedical_Allergies_${currentUser.email}`, mergedProfile.allergies);
  };

  const logout = async () => {
    try {
      await firebaseSignOut(auth);
      const theme = localStorage.getItem('aiMedicalTheme');
      localStorage.removeItem('aiMedicalLoggedIn');
      localStorage.removeItem('aiMedicalUserEmail');
      localStorage.removeItem('aiMedicalUserName');
      if (theme) localStorage.setItem('aiMedicalTheme', theme);
    } catch (err) {
      console.error('Logout error:', err);
    }
  };

  const value = {
    currentUser,
    userProfile,
    loading,
    updateUserProfile,
    logout,
  };

  return (
    <AuthContext.Provider value={value}>
      {loading ? <div className="app-startup" role="status" aria-live="polite"><IconLogo size={48} /><div className="app-startup-brand">MedAssist AI</div><span className="app-startup-spinner" aria-hidden="true" /><span>Preparing your workspace...</span></div> : children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
