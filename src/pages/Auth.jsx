import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { auth, db } from '../firebase';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { saveProfileToBackend } from '../utils/storageSync';
import {
  IconLogo,
  IconAlert,
  IconCheck,
  IconArrowLeft,
  IconShield,
  IconSun,
  IconMoon
} from '../components/Icons';

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [showPopup, setShowPopup] = useState(false);
  const [isSigningUp, setIsSigningUp] = useState(false);

  // Form States
  const [userName, setUserName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [theme, setTheme] = useState(() => localStorage.getItem('aiMedicalTheme') || 'light');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('aiMedicalTheme', theme);
    localStorage.setItem('med-theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme(t => t === 'light' ? 'dark' : 'light');

  useEffect(() => {
    if (currentUser && !showPopup && !isSigningUp) {
      navigate('/dashboard');
    }
  }, [currentUser, showPopup, isSigningUp, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');
    setIsLoading(true);

    if (!isLogin) {
      // Sign up & Firestore + SQLite profile creation
      setIsSigningUp(true);
      try {
        const cleanName = userName.trim() || 'Patient';
        localStorage.setItem('aiMedicalUserName', cleanName);
        const userCredential = await createUserWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;
        await updateProfile(user, { displayName: cleanName }).catch(() => { });

        const newProfile = {
          uid: user.uid,
          name: cleanName,
          email: user.email,
          profilePic: null,
          age: '',
          gender: '',
          bloodGroup: '',
          allergies: 'None',
        };

        await Promise.allSettled([
          setDoc(doc(db, 'profiles', user.uid), {
            ...newProfile,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }, { merge: true }),
          saveProfileToBackend(user, newProfile),
        ]);

        // Send email verification
        await sendEmailVerification(user).catch(() => { });
        setShowPopup(true);
      } catch (error) {
        console.error('Signup error:', error);
        if (error.code === 'auth/email-already-in-use') {
          setErrorMessage('This email is already registered. Please sign in.');
        } else if (error.code === 'auth/weak-password') {
          setErrorMessage('Password must be at least 6 characters long.');
        } else if (error.code === 'auth/invalid-email') {
          setErrorMessage('Please enter a valid email address.');
        } else {
          setErrorMessage(error.message);
        }
      }
    } else {
      // Sign In
      try {
        await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
        const userCredential = await signInWithEmailAndPassword(auth, email, password);
        const user = userCredential.user;

        localStorage.setItem('aiMedicalLoggedIn', 'true');
        localStorage.setItem('aiMedicalUserEmail', user.email);

        navigate('/dashboard');
      } catch (error) {
        console.error('Login error:', error);
        if (
          error.code === 'auth/user-not-found' ||
          error.code === 'auth/wrong-password' ||
          error.code === 'auth/invalid-credential'
        ) {
          setErrorMessage('Invalid email or password.');
        } else {
          setErrorMessage(error.message);
        }
      }
    }
    setIsSigningUp(false);
    setIsLoading(false);
  };

  // Forgot password
  const handleForgotPassword = async () => {
    setErrorMessage('');
    setSuccessMessage('');
    if (!email) {
      setErrorMessage('Please enter your email address first.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      setSuccessMessage('Password reset link sent to your email.');
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        setErrorMessage('No account found with this email address.');
      } else {
        setErrorMessage(error.message);
      }
    }
  };

  const closePopupAndSwitch = () => {
    setShowPopup(false);
    setIsSigningUp(false);
    if (currentUser) {
      navigate('/dashboard');
      return;
    }
    setIsLogin(true);
    setUserName('');
    setEmail('');
    setPassword('');
  };

  const toggleAuthMode = () => {
    setIsLogin(!isLogin);
    setErrorMessage('');
    setSuccessMessage('');
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: 'var(--bg-primary)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '24px',
        position: 'relative',
      }}
    >
      {/* Top Left Navigation Link */}
      <div style={{ position: 'absolute', top: '24px', left: '24px' }}>
        <Link
          to="/"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            color: 'var(--text-secondary)',
            fontSize: '0.875rem',
            fontWeight: 600,
          }}
        >
          <IconArrowLeft size={16} />
          <span>Back to Home</span>
        </Link>
      </div>

      {/* Top Right Theme Toggle */}
      <div style={{ position: 'absolute', top: '24px', right: '24px' }}>
        <button
          onClick={toggleTheme}
          className="btn-icon"
          style={{ border: '1px solid var(--border-default)' }}
          title="Toggle color theme"
        >
          {theme === 'light' ? <IconMoon size={16} /> : <IconSun size={16} />}
        </button>
      </div>

      {/* Auth Card */}
      <div
        className="card"
        style={{
          padding: '36px 32px',
          width: '100%',
          maxWidth: '420px',
          boxShadow: 'var(--shadow-xl)',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '24px' }}>
          <div style={{ display: 'inline-flex', justifyContent: 'center', marginBottom: '12px' }}>
            <IconLogo size={42} />
          </div>

          <h2 style={{ fontSize: '1.35rem', fontWeight: 800, margin: '0 0 6px 0', letterSpacing: '-0.02em' }}>
            {isLogin ? 'Sign In to MedAssist AI' : 'Create Clinical Account'}
          </h2>

          <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.4 }}>
            {isLogin
              ? 'Access clinical consultations and encrypted health records'
              : 'Register for personalized symptom intelligence and vitals logging'}
          </p>
        </div>

        {/* Error / Success Notifications */}
        {errorMessage && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '16px',
              fontSize: '0.8125rem',
              fontWeight: 600,
              backgroundColor: 'var(--danger-bg)',
              color: 'var(--danger)',
              border: '1px solid var(--danger)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <IconAlert size={16} />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '16px',
              fontSize: '0.8125rem',
              fontWeight: 600,
              backgroundColor: 'var(--success-bg)',
              color: 'var(--success)',
              border: '1px solid var(--success)',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
            }}
          >
            <IconCheck size={16} />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {!isLogin && (
            <div>
              <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                Full Name
              </label>
              <input
                type="text"
                placeholder="e.g. Dr. Alex Vance / Patient Name"
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                required
              />
            </div>
          )}

          <div>
            <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
              Email Address
            </label>
            <input
              type="email"
              autoComplete="email"
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '4px' }}>
              <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                Password
              </label>
              {isLogin && (
                <button
                  type="button"
                  onClick={handleForgotPassword}
                  style={{
                    color: 'var(--accent-primary)',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    padding: 0,
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  Forgot password?
                </button>
              )}
            </div>
            <input
              type="password"
              autoComplete={isLogin ? "current-password" : "new-password"}
              placeholder="Minimum 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength="6"
            />
          </div>

          {isLogin && <label className="remember-session"><input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} /> <span>Remember me on this device</span></label>}
          <button
            type="submit"
            disabled={isLoading}
            className="btn-primary"
            style={{ padding: '12px', fontSize: '0.9375rem', marginTop: '6px' }}
          >
            {isLoading ? 'Authenticating...' : (isLogin ? 'Sign In' : 'Create Account')}
          </button>
        </form>

        <div style={{ marginTop: '22px', textAlign: 'center', fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
          {isLogin ? "Don't have an account? " : 'Already registered? '}
          <button
            type="button"
            onClick={toggleAuthMode}
            style={{
              color: 'var(--accent-primary)',
              fontWeight: 700,
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            {isLogin ? 'Register now' : 'Sign in'}
          </button>
        </div>
      </div>

      {/* Account Verification Modal */}
      {showPopup && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ textAlign: 'center', maxWidth: '380px' }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--success-bg)',
                color: 'var(--success)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 14px auto',
              }}
            >
              <IconCheck size={26} />
            </div>

            <h3 style={{ fontSize: '1.125rem', fontWeight: 800, margin: '0 0 8px 0' }}>
              Account Created
            </h3>

            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '22px', lineHeight: 1.5 }}>
              A verification confirmation link has been sent to <strong>{email}</strong>.
            </p>

            <button
              onClick={closePopupAndSwitch}
              className="btn-primary"
              style={{ width: '100%', padding: '10px' }}
            >
              Continue to Sign In
            </button>
          </div>
        </div>
      )}
    </div>
  );
}