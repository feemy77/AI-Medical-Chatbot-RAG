import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  IconLogo,
  IconShield,
  IconActivity,
  IconStethoscope,
  IconMic,
  IconSun,
  IconMoon,
  IconArrowRight,
  IconPhone,
  IconAlert,
  IconCheck
} from '../components/Icons';

export default function Home() {
  const navigate = useNavigate();
  const { currentUser, userProfile, logout, updateUserProfile } = useAuth();

  const [theme, setTheme] = useState(() => localStorage.getItem('aiMedicalTheme') || 'light');
  const [showDisclaimer, setShowDisclaimer] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('aiMedicalTheme', theme);
    localStorage.setItem('med-theme', theme);
  }, [theme]);

  // Show medical disclaimer on first login if not yet seen
  useEffect(() => {
    if (currentUser?.email) {
      const seen = localStorage.getItem(`aiMedical_DisclaimerSeen_${currentUser.email}`);
      if (seen !== 'true' && !userProfile?.disclaimerAccepted) {
        setShowDisclaimer(true);
      } else {
        setShowDisclaimer(false);
      }
    }
  }, [currentUser, userProfile]);

  const acceptDisclaimer = () => {
    if (currentUser?.email) {
      localStorage.setItem(`aiMedical_DisclaimerSeen_${currentUser.email}`, 'true');
      updateUserProfile({ disclaimerAccepted: true }).catch(() => {});
    }
    setShowDisclaimer(false);
  };

  const handleConsultationClick = () => {
    if (currentUser) {
      navigate('/chat');
    } else {
      navigate('/auth');
    }
  };

  const toggleTheme = () => setTheme(t => t === 'light' ? 'dark' : 'light');

  return (
    <div style={{ minHeight: '100vh', backgroundColor: 'var(--bg-primary)', display: 'flex', flexDirection: 'column' }}>
      
      {/* Navigation Bar */}
      <nav
        className="home-nav"
        style={{
          height: 'var(--header-height)',
          backgroundColor: 'var(--bg-secondary)',
          borderBottom: '1px solid var(--border-default)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 32px',
          position: 'sticky',
          top: 0,
          zIndex: 50,
        }}
      >
        <div className="home-brand" style={{ display: 'flex', alignItems: 'center', gap: '12px', cursor: 'pointer' }} onClick={() => navigate('/')}>
          <IconLogo size={32} />
          <div>
            <span style={{ fontSize: '1.1rem', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.02em', display: 'block', lineHeight: 1.2 }}>
              MedAssist AI
            </span>
            <span className="home-brand-tagline" style={{ fontSize: '0.6875rem', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              Clinical Intelligence Platform
            </span>
          </div>
        </div>

        <div className="home-nav-actions" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          {currentUser ? (
            <>
              <Link to="/chat" className="btn-ghost">
                Consultation
              </Link>
              <Link to="/dashboard" className="btn-ghost">
                Dashboard
              </Link>
              <Link to="/profile" className="btn-ghost home-extra-action">
                Profile
              </Link>
              <button
                onClick={() => logout()}
                className="btn-ghost home-extra-action"
                style={{ color: 'var(--danger)' }}
              >
                Sign Out
              </button>
            </>
          ) : (
            <Link to="/auth" className="btn-primary" style={{ padding: '8px 18px' }}>
              Sign In / Register
            </Link>
          )}

          <button
            onClick={toggleTheme}
            className="btn-icon"
            style={{ border: '1px solid var(--border-default)' }}
            title="Toggle color theme"
          >
            {theme === 'light' ? <IconMoon size={16} /> : <IconSun size={16} />}
          </button>
        </div>
      </nav>

      {/* Hero Section */}
      <section
        style={{
          padding: '80px 24px 70px',
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--bg-secondary)',
          borderBottom: '1px solid var(--border-default)',
        }}
      >
        <div className="badge badge-blue" style={{ marginBottom: '20px' }}>
          Enterprise Clinical AI & Retrieval-Augmented Generation
        </div>

        <h1
          style={{
            fontSize: 'clamp(2rem, 5vw, 3.25rem)',
            fontWeight: 900,
            color: 'var(--text-primary)',
            maxWidth: '850px',
            lineHeight: 1.18,
            letterSpacing: '-0.03em',
            marginBottom: '20px',
          }}
        >
          Clinical-Grade Symptom Intelligence & Biomarker Analytics
        </h1>

        <p
          style={{
            fontSize: '1.125rem',
            color: 'var(--text-secondary)',
            maxWidth: '680px',
            margin: '0 auto 36px auto',
            lineHeight: 1.6,
          }}
        >
          Bilingual symptom consultation in English and Roman Urdu, automated drug-allergy contraindication screening, and longitudinal vitals tracking.
        </p>

        <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            onClick={handleConsultationClick}
            className="btn-primary"
            style={{ padding: '14px 32px', fontSize: '1rem', borderRadius: 'var(--radius-full)' }}
          >
            <span>Start Clinical Consultation</span>
            <IconArrowRight size={18} />
          </button>

          {currentUser && (
            <button
              onClick={() => navigate('/dashboard')}
              className="btn-secondary"
              style={{ padding: '14px 28px', fontSize: '1rem', borderRadius: 'var(--radius-full)' }}
            >
              <span>View Health Dashboard</span>
            </button>
          )}
        </div>
      </section>

      {/* Feature Architecture Cards */}
      <section
        style={{
          maxWidth: '1200px',
          margin: '60px auto',
          padding: '0 24px',
          width: '100%',
        }}
      >
        <div style={{ textAlign: 'center', marginBottom: '40px' }}>
          <h2 style={{ fontSize: '1.6rem', fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 8px 0' }}>
            Built for Clinical Accuracy & Patient Safety
          </h2>
          <p style={{ fontSize: '0.9375rem', color: 'var(--text-secondary)', margin: 0 }}>
            Modern hybrid architecture combining localized medical models with cloud retrieval.
          </p>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: '24px',
          }}
        >
          <div className="card" style={{ padding: '28px' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--bg-active)',
                color: 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}
            >
              <IconStethoscope size={22} />
            </div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 8px 0' }}>
              RAG Clinical Retrieval
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              Retrieves validated clinical protocols from structured medical vectors to reduce hallucination and improve diagnostic context.
            </p>
          </div>

          <div className="card" style={{ padding: '28px' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'rgba(5, 150, 105, 0.1)',
                color: 'var(--success)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}
            >
              <IconShield size={22} />
            </div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 8px 0' }}>
              Allergy & Safety Filtering
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              Automatic contraindication checks against the patient's recorded drug allergies before offering medication guidance.
            </p>
          </div>

          <div className="card" style={{ padding: '28px' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'rgba(217, 119, 6, 0.1)',
                color: 'var(--warning)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}
            >
              <IconMic size={22} />
            </div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 8px 0' }}>
              Bilingual Voice Interface
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              Speech-to-text and auditory responses supporting English and Roman Urdu for accessible regional patient communication.
            </p>
          </div>

          <div className="card" style={{ padding: '28px' }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'rgba(37, 99, 235, 0.1)',
                color: 'var(--accent-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: '16px',
              }}
            >
              <IconActivity size={22} />
            </div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 8px 0' }}>
              Vitals & BMI Monitoring
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, margin: 0 }}>
              Longitudinal tracking of blood pressure, pulse, body temperature, and body mass index stored securely in cloud history.
            </p>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer
        style={{
          marginTop: 'auto',
          borderTop: '1px solid var(--border-default)',
          backgroundColor: 'var(--bg-secondary)',
          padding: '24px 32px',
          textAlign: 'center',
          fontSize: '0.8125rem',
          color: 'var(--text-tertiary)',
        }}
      >
        MedAssist AI Platform — Clinical Intelligence & Educational Triage. All clinical data encrypted and protected.
      </footer>

      {/* Clinical Disclaimer Modal */}
      {showDisclaimer && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ maxWidth: '480px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'var(--bg-active)',
                  color: 'var(--accent-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconShield size={20} />
              </div>
              <h3 style={{ fontSize: '1.125rem', fontWeight: 800, margin: 0 }}>
                Important Clinical Notice
              </h3>
            </div>

            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: '16px' }}>
              This platform provides preliminary educational insights and symptom categorization. It is not an automated doctor and does not replace emergency clinical evaluation.
            </p>

            <div
              style={{
                backgroundColor: 'var(--danger-bg)',
                border: '1px solid var(--danger)',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                marginBottom: '20px',
                fontSize: '0.8125rem',
                color: 'var(--danger)',
                lineHeight: 1.5,
              }}
            >
              <strong>Emergency Warning:</strong> If experiencing acute chest distress, loss of consciousness, severe trauma, or airway compromise, contact emergency dispatch (1122) immediately.
            </div>

            <button
              onClick={acceptDisclaimer}
              className="btn-primary"
              style={{ width: '100%', padding: '12px' }}
            >
              Acknowledge & Continue
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
