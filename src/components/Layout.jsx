/**
 * MedAssist AI — Enterprise Clinical Layout & Sidebar Navigation
 * Built for high-end medical SaaS workflows with responsive desktop/mobile drawer,
 * extensible navigation sections, zero emojis, and seamless Dashboard routing.
 */
import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  IconLogo, IconChat, IconDashboard, IconUser,
  IconLogOut, IconMenu, IconClose, IconSun, IconMoon,
  IconShield, IconPlus, IconArrowLeft, IconChevronRight
} from './Icons';

// Extensible Navigation Configuration
// New features (e.g. Lab Reports, Prescriptions) can be added here without touching layout logic
export const WORKSPACE_NAV_ITEMS = [
  { path: '/dashboard', label: 'Dashboard', icon: IconDashboard },
  { path: '/chat', label: 'Consultation', icon: IconChat },
];

export const ACCOUNT_NAV_ITEMS = [
  { path: '/profile', label: 'Patient Profile', icon: IconUser },
];

export default function Layout({ children, title, sidebarExtra, showBackToDashboard = true }) {
  const { currentUser, userProfile, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Responsive sidebar states
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth < 1024 : false);
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : false));
  const [theme, setTheme] = useState(() => localStorage.getItem('aiMedicalTheme') || 'light');

  // Synchronize theme across entire DOM
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('aiMedicalTheme', theme);
    localStorage.setItem('med-theme', theme);
  }, [theme]);

  // Keyboard opening changes viewport height; only reset the drawer when the width breakpoint changes.
  useEffect(() => {
    const breakpoint = window.matchMedia('(max-width: 1023px)');
    const handleBreakpoint = event => {
      setIsMobile(event.matches);
      setSidebarOpen(!event.matches);
    };
    breakpoint.addEventListener('change', handleBreakpoint);
    return () => breakpoint.removeEventListener('change', handleBreakpoint);
  }, []);

  const handleNav = (path) => {
    navigate(path);
    if (isMobile) setSidebarOpen(false);
  };

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  const toggleTheme = () => {
    setTheme(prev => (prev === 'light' ? 'dark' : 'light'));
  };

  const userName = userProfile?.name || currentUser?.displayName || currentUser?.email?.split('@')[0] || 'Patient';
  const initials = userName.slice(0, 2).toUpperCase();

  const isCurrentDashboard = location.pathname === '/dashboard';

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: 'var(--bg-primary)', position: 'relative' }}>
      
      {/* Mobile Drawer Backdrop */}
      {isMobile && sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            zIndex: 90,
            animation: 'fadeIn 200ms ease-out',
          }}
        />
      )}

      {/* ── SIDEBAR ────────────────────────────────────────────── */}
      <aside
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          bottom: 0,
          width: 'var(--sidebar-width)',
          backgroundColor: 'var(--bg-sidebar)',
          borderRight: '1px solid var(--border-default)',
          display: 'flex',
          flexDirection: 'column',
          zIndex: 95,
          transform: !sidebarOpen ? 'translateX(-100%)' : 'translateX(0)',
          transition: 'transform 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          boxShadow: isMobile && sidebarOpen ? 'var(--shadow-xl)' : 'none',
        }}
      >
        {/* Brand Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '18px 16px',
            borderBottom: '1px solid var(--border-default)',
            minHeight: 'var(--header-height)',
            boxSizing: 'border-box',
          }}
        >
          <div
            onClick={() => handleNav('/dashboard')}
            style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}
          >
            <IconLogo size={32} />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                MedAssist AI
              </span>
              <span style={{ fontSize: '0.6875rem', color: 'var(--text-tertiary)', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                Clinical Platform
              </span>
            </div>
          </div>

          {/* Close button for mobile or desktop toggle */}
          <button
            onClick={() => setSidebarOpen(false)}
            className="btn-icon"
            style={{ width: '30px', height: '30px' }}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <IconClose size={16} />
          </button>
        </div>

        {/* Scrollable Navigation Body */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '14px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            minHeight: 0,
          }}
        >
          {/* Main Navigation Section */}
          <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em', padding: '6px 8px 4px' }}>
            Main Workspace
          </div>

          {WORKSPACE_NAV_ITEMS.map(link => {
            const active = location.pathname === link.path;
            const Icon = link.icon;
            return (
              <button
                key={link.path}
                onClick={() => handleNav(link.path)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '9px 12px',
                  borderRadius: 'var(--radius-md)',
                  fontSize: '0.875rem',
                  fontWeight: active ? 700 : 500,
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                  border: active ? '1px solid var(--border-focus)' : '1px solid transparent',
                  cursor: 'pointer',
                  width: '100%',
                  textAlign: 'left',
                  transition: 'all var(--transition-fast)',
                  boxSizing: 'border-box',
                }}
                onMouseEnter={(e) => { if (!active) e.currentTarget.style.backgroundColor = 'var(--bg-hover)'; }}
                onMouseLeave={(e) => { if (!active) e.currentTarget.style.backgroundColor = 'transparent'; }}
              >
                <Icon size={17} />
                <span>{link.label}</span>
              </button>
            );
          })}

          {/* Dedicated Extra Slot: Recent Consultations (Never squished or truncated) */}
          {sidebarExtra && (
            <div
              style={{
                marginTop: '10px',
                paddingTop: '10px',
                borderTop: '1px solid var(--border-light)',
                display: 'flex',
                flexDirection: 'column',
                flex: '1 1 0',
                minHeight: 0,
              }}
            >
              {typeof sidebarExtra === 'function' ? sidebarExtra(() => isMobile && setSidebarOpen(false)) : sidebarExtra}
            </div>
          )}

        </div>
        <div style={{ flexShrink: 0, padding: '0 12px 14px' }}>
          {/* Account & Administration Section */}
          <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.08em', padding: '14px 8px 4px', marginTop: 'auto' }}>
            Settings & Account
          </div>

          {ACCOUNT_NAV_ITEMS.map(link => {
            const active = location.pathname === link.path;
            const Icon = link.icon;
            return (
              <button
                key={link.path}
                onClick={() => handleNav(link.path)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  padding: '9px 12px',
                  borderRadius: 'var(--radius-md)',
                  fontSize: '0.875rem',
                  fontWeight: active ? 700 : 500,
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  backgroundColor: active ? 'var(--bg-active)' : 'transparent',
                  border: active ? '1px solid var(--border-focus)' : '1px solid transparent',
                  cursor: 'pointer',
                  width: '100%',
                  textAlign: 'left',
                  transition: 'all var(--transition-fast)',
                  boxSizing: 'border-box',
                }}
                onMouseEnter={(e) => { if (!active) e.currentTarget.style.backgroundColor = 'var(--bg-hover)'; }}
                onMouseLeave={(e) => { if (!active) e.currentTarget.style.backgroundColor = 'transparent'; }}
              >
                <Icon size={17} />
                <span>{link.label}</span>
              </button>
            );
          })}
        </div>

        {/* Fixed Footer: User Profile & Quick Actions */}
        <div
          style={{
            padding: '12px 14px',
            borderTop: '1px solid var(--border-default)',
            backgroundColor: 'var(--bg-tertiary)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          {/* User Mini Card */}
          <div
            onClick={() => handleNav('/profile')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '8px 10px',
              borderRadius: 'var(--radius-md)',
              cursor: 'pointer',
              backgroundColor: 'var(--bg-secondary)',
              border: '1px solid var(--border-default)',
              transition: 'border-color var(--transition-fast)',
            }}
          >
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 'var(--radius-full)',
                background: 'var(--accent-gradient)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.8125rem',
                flexShrink: 0,
              }}
            >
              {initials}
            </div>
            <div style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
              <div style={{ fontSize: '0.8125rem', fontWeight: 700, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {userName}
              </div>
              <div style={{ fontSize: '0.6875rem', color: 'var(--text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {currentUser?.email || 'Authenticated'}
              </div>
            </div>
          </div>

          {/* Quick Actions Row */}
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              onClick={toggleTheme}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '7px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--text-secondary)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              title="Toggle Color Theme"
            >
              {theme === 'light' ? <IconMoon size={14} /> : <IconSun size={14} />}
              <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
            </button>

            <button
              onClick={handleLogout}
              style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                padding: '7px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--danger)',
                fontSize: '0.75rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
              title="Sign Out"
            >
              <IconLogOut size={14} />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* ── MAIN CONTENT WORKSPACE ─────────────────────────────── */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          minWidth: 0,
          marginLeft: sidebarOpen ? 'var(--sidebar-width)' : 0,
          transition: 'margin-left 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          minHeight: '100vh',
        }}
      >
        {/* Top Navbar with Breadcrumb & Quick Dashboard Jump */}
        <header
          style={{
            height: 'var(--header-height)',
            borderBottom: '1px solid var(--border-default)',
            backgroundColor: 'var(--bg-secondary)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 20px',
            position: 'sticky',
            top: 0,
            zIndex: 40,
            boxSizing: 'border-box',
          }}
        >
          {/* Left: Sidebar Toggle & Breadcrumb */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="btn-icon"
              style={{ width: '34px', height: '34px' }}
              aria-label="Toggle sidebar"
              title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            >
              <IconMenu size={18} />
            </button>

            {/* Breadcrumb Navigation */}
            <div className="workspace-breadcrumb" style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.875rem' }}>
              <span
                onClick={() => handleNav('/dashboard')}
                style={{
                  color: isCurrentDashboard ? 'var(--text-primary)' : 'var(--text-tertiary)',
                  fontWeight: isCurrentDashboard ? 700 : 500,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                Dashboard
              </span>

              {!isCurrentDashboard && (
                <>
                  <IconChevronRight size={14} style={{ color: 'var(--text-tertiary)' }} />
                  <span style={{ color: 'var(--text-primary)', fontWeight: 700 }}>
                    {title || 'Current View'}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Right: Quick Action & Security Badge */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {/* Quick Back to Dashboard Button when on other pages */}
            {!isCurrentDashboard && showBackToDashboard && (
              <button
                onClick={() => handleNav('/dashboard')}
                className="btn-secondary workspace-dashboard-button"
                style={{
                  padding: '5px 12px',
                  fontSize: '0.75rem',
                  gap: '6px',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                <IconArrowLeft size={13} />
                <span>Dashboard</span>
              </button>
            )}

            <span className="badge badge-green workspace-security-badge" style={{ gap: '6px', fontSize: '0.6875rem' }}>
              <IconShield size={12} />
              <span>HIPAA / Encrypted</span>
            </span>
          </div>
        </header>

        {/* Dynamic Page Content */}
        <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          {children}
        </main>
      </div>
    </div>
  );
}
