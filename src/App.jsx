import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import ReminderService from './components/ReminderService';

// Pages
import Home from './pages/Home';
import Auth from './pages/Auth';
import Chat from './pages/Chat';
import Profile from './pages/Profile';
import Dashboard from './pages/Dashboard';
import NearbyCare from './pages/NearbyCare';
import SymptomAssessment from './pages/SymptomAssessment';

function AndroidBackNavigation() {
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'android') return undefined;
    let cancelled = false;
    let handle;
    CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (location.pathname === '/chat' || location.pathname === '/profile' || location.pathname.startsWith('/dashboard/') || location.pathname === '/nearby-care' || location.pathname === '/symptom-check') {
        navigate('/dashboard', { replace: true });
      } else if (location.pathname === '/dashboard') {
        CapacitorApp.minimizeApp();
      } else if (canGoBack) {
        navigate(-1);
      } else {
        CapacitorApp.minimizeApp();
      }
    }).then(listener => { if (cancelled) listener.remove(); else handle = listener; });
    return () => { cancelled = true; if (handle) handle.remove(); };
  }, [location.pathname, navigate]);
  return null;
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ReminderService />
        <AndroidBackNavigation />
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<Home />} />
          <Route path="/auth" element={<Auth />} />

          {/* Authenticated Protected Routes */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />
          {['bmi', 'vitals', 'reminders', 'records'].map(section => (
            <Route key={section} path={`/dashboard/${section}`} element={<ProtectedRoute><Dashboard section={section} /></ProtectedRoute>} />
          ))}
          <Route path="/symptom-check" element={<ProtectedRoute><SymptomAssessment /></ProtectedRoute>} />
          <Route path="/nearby-care" element={<ProtectedRoute><NearbyCare /></ProtectedRoute>} />
          <Route
            path="/chat"
            element={
              <ProtectedRoute>
                <Chat />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <Profile />
              </ProtectedRoute>
            }
          />

          {/* Fallback route */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
