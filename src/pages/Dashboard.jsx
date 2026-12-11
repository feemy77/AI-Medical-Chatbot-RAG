import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  collection,
  getDocs,
  onSnapshot,
} from 'firebase/firestore';
import {
  fetchVitalsFromBackend,
  fetchChatsFromBackend,
  mergeRecordsById,
  readLocalCache,
  writeLocalCache,
  saveVitalEverywhere,
  deleteVitalEverywhere,
  formatTimestamp,
} from '../utils/storageSync';
import Layout from '../components/Layout';
import {
  IconActivity,
  IconHeart,
  IconThermometer,
  IconRefresh,
  IconTrash,
  IconCheck,
  IconAlert,
  IconPlus,
  IconClock,
  IconChat,
  IconUser,
  IconArrowRight,
  IconShield,
  IconPhone
} from '../components/Icons';

export default function Dashboard() {
  const navigate = useNavigate();
  const { currentUser, userProfile } = useAuth();

  // Clinical Warning / Disclaimer State (Shown on first landing after login)
  const [showWarningModal, setShowWarningModal] = useState(false);
  const [warningAgreed, setWarningAgreed] = useState(false);

  // BMI Calculator States
  const [heightCm, setHeightCm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [bmiResult, setBmiResult] = useState(null);
  const [bmiError, setBmiError] = useState('');

  // Vitals Tracking States
  const [systolic, setSystolic] = useState('');
  const [diastolic, setDiastolic] = useState('');
  const [heartRate, setHeartRate] = useState('');
  const [temperature, setTemperature] = useState('');
  const [vitalWeight, setVitalWeight] = useState('');
  const [vitalNotes, setVitalNotes] = useState('');
  const [vitalsSaving, setVitalsSaving] = useState(false);
  const [vitalsMessage, setVitalsMessage] = useState({ text: '', type: '' });

  // History State
  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [recentChats, setRecentChats] = useState([]);

  // Check clinical disclaimer status on mount
  useEffect(() => {
    if (currentUser?.email) {
      const seen = localStorage.getItem(`aiMedical_DisclaimerSeen_${currentUser.email}`);
      if (seen !== 'true') {
        setShowWarningModal(true);
      }
    }
  }, [currentUser]);

  useEffect(() => {
    if (!showWarningModal) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [showWarningModal]);

  const handleAcceptWarning = () => {
    if (currentUser?.email) {
      localStorage.setItem(`aiMedical_DisclaimerSeen_${currentUser.email}`, 'true');
    }
    setShowWarningModal(false);
  };

  // Sync vitals & recent consultations from local cache, Backend SQLite, and Firestore
  const fetchHistory = async () => {
    if (!currentUser) return;
    try {
      setLoadingHistory(true);
      const cached = readLocalCache(currentUser, 'vitals', []);
      const [fsSnap, beList] = await Promise.all([
        getDocs(collection(db, 'profiles', currentUser.uid, 'vitals')).catch(() => null),
        fetchVitalsFromBackend(currentUser),
      ]);
      const fsRecords = fsSnap
        ? fsSnap.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }))
        : [];
      const merged = mergeRecordsById(fsRecords, mergeRecordsById(beList, cached, 'createdAt'), 'createdAt');
      setHistory(merged);
      writeLocalCache(currentUser, 'vitals', merged);
    } catch (err) {
      console.error('Error fetching vitals history:', err);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (!currentUser) {
      setHistory([]);
      setRecentChats([]);
      setLoadingHistory(false);
      return;
    }

    let isMounted = true;
    const cachedVitals = readLocalCache(currentUser, 'vitals', []);
    if (cachedVitals.length > 0) {
      setHistory(cachedVitals);
      setLoadingHistory(false);
    }

    let backendVitals = [];
    fetchVitalsFromBackend(currentUser).then((beList) => {
      if (!isMounted) return;
      backendVitals = beList;
      setHistory((prev) => {
        const merged = mergeRecordsById(prev, beList, 'createdAt');
        writeLocalCache(currentUser, 'vitals', merged);
        return merged;
      });
      setLoadingHistory(false);
    });

    const vitalsRef = collection(db, 'profiles', currentUser.uid, 'vitals');
    const unsubVitals = onSnapshot(
      vitalsRef,
      (snapshot) => {
        if (!isMounted) return;
        const fsRecords = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }));
        setHistory((prev) => {
          const merged = mergeRecordsById(fsRecords, mergeRecordsById(backendVitals, prev, 'createdAt'), 'createdAt');
          writeLocalCache(currentUser, 'vitals', merged);
          return merged;
        });
        setLoadingHistory(false);
      },
      (err) => {
        console.error('Error syncing vitals from Firestore:', err);
        setLoadingHistory(false);
      }
    );

    const cachedChats = readLocalCache(currentUser, 'chats', []);
    if (cachedChats.length > 0) setRecentChats(cachedChats);

    let backendChats = [];
    fetchChatsFromBackend(currentUser).then((beChats) => {
      if (!isMounted || !beChats.length) return;
      backendChats = beChats;
      setRecentChats((prev) => {
        const merged = mergeRecordsById(prev, beChats, 'updatedAt');
        writeLocalCache(currentUser, 'chats', merged);
        return merged;
      });
    });

    const chatsRef = collection(db, 'profiles', currentUser.uid, 'chats');
    const unsubChats = onSnapshot(
      chatsRef,
      (snapshot) => {
        if (!isMounted) return;
        const fsChats = snapshot.docs.map(docSnap => ({ id: docSnap.id, ...docSnap.data() }));
        setRecentChats((prev) => {
          const merged = mergeRecordsById(fsChats, mergeRecordsById(backendChats, prev, 'updatedAt'), 'updatedAt');
          writeLocalCache(currentUser, 'chats', merged);
          return merged;
        });
      },
      (err) => {
        console.error('Error syncing recent chats on Dashboard:', err);
      }
    );

    return () => {
      isMounted = false;
      unsubVitals();
      unsubChats();
    };
  }, [currentUser]);

  // BMI Calculation with clinical categorization
  const handleCalculateBmi = (e) => {
    if (e) e.preventDefault();
    setBmiError('');

    const h = parseFloat(heightCm);
    const w = parseFloat(weightKg);

    if (!h || h <= 40 || h > 260) {
      setBmiError('Please enter a valid height between 40 cm and 260 cm.');
      return;
    }
    if (!w || w <= 10 || w > 350) {
      setBmiError('Please enter a valid weight between 10 kg and 350 kg.');
      return;
    }

    const heightInMeters = h / 100;
    const bmi = +(w / (heightInMeters * heightInMeters)).toFixed(1);

    let category = '';
    let color = '';
    let advice = '';

    if (bmi < 18.5) {
      category = 'Underweight';
      color = 'var(--accent-primary)';
      advice = 'Nutrient-rich diet with balanced calories and consultation with a clinical dietitian is advised.';
    } else if (bmi >= 18.5 && bmi <= 24.9) {
      category = 'Normal Weight';
      color = 'var(--success)';
      advice = 'Within target clinical range. Maintain regular hydration, physical activity, and balanced nutrition.';
    } else if (bmi >= 25 && bmi <= 29.9) {
      category = 'Overweight';
      color = 'var(--warning)';
      advice = 'Cardiovascular conditioning and portion-balanced meals recommended to reduce metabolic strain.';
    } else {
      category = 'Obese Class';
      color = 'var(--danger)';
      advice = 'Consult a healthcare physician for structured metabolic evaluation and clinical weight guidance.';
    }

    setBmiResult({ bmi, category, color, advice, height: h, weight: w });
  };

  const handleSaveBmiRecord = async () => {
    if (!bmiResult || !currentUser) return;
    try {
      const bmiRecord = {
        type: 'bmi',
        bmi: bmiResult.bmi,
        category: bmiResult.category,
        height: bmiResult.height,
        weight: bmiResult.weight,
      };
      const saved = await saveVitalEverywhere(db, currentUser, bmiRecord);
      if (!saved.firestoreOk && !saved.backendOk) {
        throw new Error(saved.firestoreError || saved.backendError || 'Save failed');
      }
      setHistory((prev) => {
        const merged = mergeRecordsById([{ ...bmiRecord, id: saved.id, createdAt: saved.createdAt }], prev, 'createdAt');
        writeLocalCache(currentUser, 'vitals', merged);
        return merged;
      });
      setVitalsMessage({ text: 'BMI record saved to clinical profile & database.', type: 'success' });
      setTimeout(() => setVitalsMessage({ text: '', type: '' }), 4000);
    } catch (err) {
      console.error('Error saving BMI:', err);
      setVitalsMessage({ text: 'Failed to save BMI record: ' + err.message, type: 'error' });
    }
  };

  // Vitals Submission
  const handleSaveVitals = async (e) => {
    e.preventDefault();
    if (!currentUser) return;

    setVitalsMessage({ text: '', type: '' });

    const s = parseInt(systolic, 10);
    const d = parseInt(diastolic, 10);
    const hr = parseInt(heartRate, 10);
    const temp = parseFloat(temperature);
    const wt = parseFloat(vitalWeight);

    if (!systolic && !diastolic && !heartRate && !temperature && !vitalWeight && !vitalNotes.trim()) {
      setVitalsMessage({ text: 'Please enter at least one vital measurement or note.', type: 'error' });
      return;
    }

    setVitalsSaving(true);

    // Clinical validations
    if (systolic && (s < 60 || s > 250)) {
      setVitalsMessage({ text: 'Systolic blood pressure must be between 60 and 250 mmHg.', type: 'error' });
      setVitalsSaving(false);
      return;
    }
    if (diastolic && (d < 30 || d > 150)) {
      setVitalsMessage({ text: 'Diastolic blood pressure must be between 30 and 150 mmHg.', type: 'error' });
      setVitalsSaving(false);
      return;
    }
    if (heartRate && (hr < 30 || hr > 220)) {
      setVitalsMessage({ text: 'Heart rate must be between 30 and 220 bpm.', type: 'error' });
      setVitalsSaving(false);
      return;
    }
    if (temperature && (temp < 90 || temp > 108)) {
      setVitalsMessage({ text: 'Body temperature must be between 90°F and 108°F.', type: 'error' });
      setVitalsSaving(false);
      return;
    }

    try {
      const vitalRecord = {
        type: 'vitals',
        systolic: s || null,
        diastolic: d || null,
        heartRate: hr || null,
        temperature: temp || null,
        weight: wt || null,
        notes: vitalNotes.trim() || null,
      };
      const saved = await saveVitalEverywhere(db, currentUser, vitalRecord);
      if (!saved.firestoreOk && !saved.backendOk) {
        throw new Error(saved.firestoreError || saved.backendError || 'Save failed');
      }

      setHistory((prev) => {
        const merged = mergeRecordsById([{ ...vitalRecord, id: saved.id, createdAt: saved.createdAt }], prev, 'createdAt');
        writeLocalCache(currentUser, 'vitals', merged);
        return merged;
      });

      setSystolic('');
      setDiastolic('');
      setHeartRate('');
      setTemperature('');
      setVitalWeight('');
      setVitalNotes('');

      setVitalsMessage({ text: 'Clinical vitals recorded and synced successfully.', type: 'success' });
      setTimeout(() => setVitalsMessage({ text: '', type: '' }), 4000);
    } catch (err) {
      console.error('Error saving vitals:', err);
      setVitalsMessage({ text: 'Failed to record vitals: ' + err.message, type: 'error' });
    } finally {
      setVitalsSaving(false);
    }
  };

  const handleDeleteRecord = async (recordId) => {
    if (!currentUser) return;
    try {
      await deleteVitalEverywhere(db, currentUser, recordId);
      setHistory(prev => {
        const filtered = prev.filter(r => r.id !== recordId);
        writeLocalCache(currentUser, 'vitals', filtered);
        return filtered;
      });
    } catch (err) {
      console.error('Error deleting record:', err);
    }
  };

  return (
    <Layout title="Dashboard" showBackToDashboard={false}>
      <div style={{ padding: '28px 24px', maxWidth: '1200px', margin: '0 auto', width: '100%', boxSizing: 'border-box' }}>
        
        {/* Welcome Banner with Quick Hub */}
        <div
          className="card"
          style={{
            padding: '26px 28px',
            marginBottom: '26px',
            background: 'var(--bg-secondary)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '18px',
          }}
        >
          <div>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--accent-primary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              Patient Monitoring Center
            </span>
            <h2 style={{ fontSize: '1.45rem', fontWeight: 800, color: 'var(--text-primary)', margin: '4px 0 6px 0', letterSpacing: '-0.02em' }}>
              Welcome, {userProfile?.name || 'Patient'}
            </h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', margin: 0 }}>
              Track physiological biomarkers, launch bilingual symptom consultations, and review verified cloud records.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-blue">
              Allergies: {userProfile?.allergies || 'None'}
            </span>
            <span className="badge badge-green">
              Database Synced
            </span>
          </div>
        </div>

        {/* Primary Hub Action Launchers (From Dashboard to Anywhere) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
            gap: '16px',
            marginBottom: '28px',
          }}
        >
          {/* Action 1: Launch Consultation */}
          <div
            onClick={() => navigate('/chat')}
            className="card"
            style={{
              padding: '20px 22px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'transform var(--transition-fast), border-color var(--transition-fast)',
              borderLeft: '4px solid var(--accent-primary)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.borderColor = 'var(--accent-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.borderColor = 'var(--border-default)';
              e.currentTarget.style.borderLeftColor = 'var(--accent-primary)';
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-active)',
                  color: 'var(--accent-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconChat size={22} />
              </div>
              <div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 2px 0' }}>
                  Start AI Consultation
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Symptom analysis in English & Roman Urdu
                </span>
              </div>
            </div>
            <IconArrowRight size={18} style={{ color: 'var(--text-tertiary)' }} />
          </div>

          {/* Action 2: Patient Health Profile */}
          <div
            onClick={() => navigate('/profile')}
            className="card"
            style={{
              padding: '20px 22px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'transform var(--transition-fast), border-color var(--transition-fast)',
              borderLeft: '4px solid var(--success)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.borderColor = 'var(--success)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.borderColor = 'var(--border-default)';
              e.currentTarget.style.borderLeftColor = 'var(--success)';
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'rgba(5, 150, 105, 0.1)',
                  color: 'var(--success)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconUser size={22} />
              </div>
              <div>
                <h3 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 2px 0' }}>
                  Safety & Allergies Profile
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Drug contraindications & patient records
                </span>
              </div>
            </div>
            <IconArrowRight size={18} style={{ color: 'var(--text-tertiary)' }} />
          </div>
        </div>

        {/* Global Feedback Banner */}
        {vitalsMessage.text && (
          <div
            style={{
              padding: '12px 18px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '24px',
              fontSize: '0.875rem',
              fontWeight: 600,
              backgroundColor: vitalsMessage.type === 'success' ? 'var(--success-bg)' : 'var(--danger-bg)',
              color: vitalsMessage.type === 'success' ? 'var(--success)' : 'var(--danger)',
              border: `1px solid ${vitalsMessage.type === 'success' ? 'var(--success)' : 'var(--danger)'}`,
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            {vitalsMessage.type === 'success' ? <IconCheck size={18} /> : <IconAlert size={18} />}
            <span>{vitalsMessage.text}</span>
          </div>
        )}

        {/* 2-Column Grid: BMI & Vitals Logger */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
            gap: '24px',
            marginBottom: '32px',
          }}
        >
          {/* Card 1: BMI Calculator */}
          <div className="card" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-active)',
                  color: 'var(--accent-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconActivity size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
                  Body Mass Index (BMI)
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Standard clinical weight-to-height index
                </span>
              </div>
            </div>

            <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginBottom: '16px', lineHeight: '1.5' }}>
              Standard WHO categorization for adult individuals aged 20 and above.
            </p>

            <form onSubmit={handleCalculateBmi} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  Height (centimeters)
                </label>
                <input
                  type="number"
                  step="0.5"
                  placeholder="e.g. 175"
                  value={heightCm}
                  onChange={(e) => setHeightCm(e.target.value)}
                  required
                />
              </div>

              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  Weight (kilograms)
                </label>
                <input
                  type="number"
                  step="0.1"
                  placeholder="e.g. 70"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  required
                />
              </div>

              {bmiError && (
                <div style={{ color: 'var(--danger)', fontSize: '0.8125rem', fontWeight: 500 }}>
                  {bmiError}
                </div>
              )}

              <button type="submit" className="btn-primary" style={{ marginTop: '4px' }}>
                Calculate BMI Index
              </button>
            </form>

            {bmiResult && (
              <div
                style={{
                  marginTop: '20px',
                  padding: '16px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-tertiary)',
                  borderLeft: `4px solid ${bmiResult.color}`,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    Calculated Value
                  </span>
                  <span style={{ fontSize: '1.75rem', fontWeight: 800, color: bmiResult.color }}>
                    {bmiResult.bmi}
                  </span>
                </div>

                <div style={{ fontSize: '0.9375rem', fontWeight: 700, color: bmiResult.color, marginTop: '2px' }}>
                  {bmiResult.category}
                </div>

                <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', margin: '8px 0 14px 0', lineHeight: '1.5' }}>
                  {bmiResult.advice}
                </p>

                <button
                  onClick={handleSaveBmiRecord}
                  className="btn-secondary"
                  style={{ width: '100%', fontSize: '0.8125rem' }}
                >
                  Save Record to Medical Profile
                </button>
              </div>
            )}
          </div>

          {/* Card 2: Vitals Tracker */}
          <div className="card" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'rgba(5, 150, 105, 0.1)',
                  color: 'var(--success)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconHeart size={20} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
                  Vitals Logger
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Log hemodynamic and thermometric vitals
                </span>
              </div>
            </div>

            <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', marginBottom: '16px', lineHeight: '1.5' }}>
              Record blood pressure, pulse, core temperature, and clinical notes to your medical history.
            </p>

            <form onSubmit={handleSaveVitals} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Systolic BP (mmHg)
                  </label>
                  <input
                    type="number"
                    placeholder="120"
                    value={systolic}
                    onChange={(e) => setSystolic(e.target.value)}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Diastolic BP (mmHg)
                  </label>
                  <input
                    type="number"
                    placeholder="80"
                    value={diastolic}
                    onChange={(e) => setDiastolic(e.target.value)}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Heart Rate (bpm)
                  </label>
                  <input
                    type="number"
                    placeholder="72"
                    value={heartRate}
                    onChange={(e) => setHeartRate(e.target.value)}
                  />
                </div>

                <div>
                  <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                    Temperature (°F)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="98.6"
                    value={temperature}
                    onChange={(e) => setTemperature(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  Weight (kg) — Optional
                </label>
                <input
                  type="number"
                  step="0.1"
                  placeholder="70.5"
                  value={vitalWeight}
                  onChange={(e) => setVitalWeight(e.target.value)}
                />
              </div>

              <div>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '4px' }}>
                  Clinical Observation / Notes
                </label>
                <input
                  type="text"
                  placeholder="e.g. Mild headache post exertion"
                  value={vitalNotes}
                  onChange={(e) => setVitalNotes(e.target.value)}
                />
              </div>

              <button
                type="submit"
                disabled={vitalsSaving}
                className="btn-primary"
                style={{ marginTop: '6px' }}
              >
                {vitalsSaving ? 'Saving Record...' : 'Log Physiological Vitals'}
              </button>
            </form>
          </div>
        </div>

        {/* Card 3: Recent Health Records Table/List */}
        <div className="card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
                Recent Clinical Records
              </h3>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                Persistent historical logs stored securely on Firestore
              </span>
            </div>

            <button
              onClick={fetchHistory}
              className="btn-secondary"
              style={{ padding: '6px 12px', fontSize: '0.8125rem' }}
            >
              <IconRefresh size={14} />
              <span>Sync Records</span>
            </button>
          </div>

          {loadingHistory ? (
            <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>
              Loading clinical records...
            </div>
          ) : history.length === 0 ? (
            <div style={{ padding: '32px 0', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>
              No health entries found. Use the BMI Calculator or Vitals Logger above to add records.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {history.map((record) => (
                <div
                  key={record.id}
                  style={{
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-default)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '12px',
                  }}
                >
                  <div>
                    {record.type === 'bmi' ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <span className="badge badge-blue">
                          BMI Entry
                        </span>
                        <strong style={{ fontSize: '0.9375rem', color: 'var(--text-primary)' }}>
                          BMI: {record.bmi}
                        </strong>
                        <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                          ({record.category}) • {record.weight} kg / {record.height} cm
                        </span>
                      </div>
                    ) : (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span className="badge badge-green">
                            Vitals Log
                          </span>
                          {record.systolic && record.diastolic && (
                            <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                              BP: {record.systolic}/{record.diastolic} mmHg
                            </span>
                          )}
                          {record.heartRate && (
                            <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                              Pulse: {record.heartRate} bpm
                            </span>
                          )}
                          {record.temperature && (
                            <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                              Temp: {record.temperature}°F
                            </span>
                          )}
                          {record.weight && (
                            <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                              Weight: {record.weight} kg
                            </span>
                          )}
                        </div>
                        {record.notes && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', marginTop: '4px', fontStyle: 'italic' }}>
                            Note: "{record.notes}"
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                      {formatTimestamp(record.createdAt || record.createdAtMs)}
                    </span>
                    <button
                      onClick={() => handleDeleteRecord(record.id)}
                      className="btn-icon"
                      style={{ color: 'var(--text-tertiary)' }}
                      title="Delete record"
                      onMouseEnter={(e) => e.currentTarget.style.color = 'var(--danger)'}
                      onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-tertiary)'}
                    >
                      <IconTrash size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ textAlign: 'center', marginTop: '20px', fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
            Biomarker and vitals logs are designed for personal clinical tracking and educational reference.
          </div>
        </div>

        {/* Card 4: Recent AI Consultations */}
        <div className="card" style={{ padding: '24px', marginTop: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
            <div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
                Recent Consultations ({recentChats.length})
              </h3>
              <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                Saved bilingual AI symptom sessions synced across cloud and local database
              </span>
            </div>

            <button
              onClick={() => navigate('/chat')}
              className="btn-secondary"
              style={{ padding: '6px 12px', fontSize: '0.8125rem' }}
            >
              <IconChat size={14} />
              <span>Open Consultation</span>
            </button>
          </div>

          {recentChats.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.875rem' }}>
              No consultation sessions recorded yet. Click "Start AI Consultation" above to begin.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {recentChats.slice(0, 8).map((chat) => (
                <div
                  key={chat.id}
                  onClick={() => navigate('/chat', { state: { chatId: chat.id } })}
                  style={{
                    padding: '12px 16px',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-default)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                    <span className="badge badge-blue">Consultation</span>
                    <span style={{ fontSize: '0.875rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {chat.title || 'Consultation Session'}
                    </span>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', flexShrink: 0 }}>
                      ({Array.isArray(chat.savedChat) ? chat.savedChat.length : 0} msgs)
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                      {formatTimestamp(chat.updatedAt || chat.updatedAtMs)}
                    </span>
                    <IconArrowRight size={14} style={{ color: 'var(--text-tertiary)' }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>

      {/* ── HIGH-IMPACT WARNING / CLINICAL DISCLAIMER MODAL ─────────────────── */}
      {showWarningModal && (
        <div className="modal-overlay warning-modal-overlay">
          <div
            className="modal-card warning-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="warning-modal-title"
            tabIndex={0}
            style={{
              maxWidth: '520px',
              borderTop: '4px solid var(--accent-primary)',
              padding: '28px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'var(--bg-active)',
                  color: 'var(--accent-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <IconShield size={24} />
              </div>
              <div>
                <h3 id="warning-modal-title" style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, letterSpacing: '-0.02em' }}>
                  Clinical Safety & Terms of Use
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Mandatory protocol acknowledgment before platform access
                </span>
              </div>
            </div>

            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', lineHeight: '1.6', marginBottom: '16px' }}>
              MedAssist AI provides preliminary symptom stratification and clinical education. It is an algorithmic decision-support tool and <strong>not</strong> a substitute for in-person evaluation by a licensed medical practitioner.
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
              <strong>Emergency Dispatch Notice:</strong> For chest pressure, sudden numbness, uncontrolled hemorrhaging, or severe respiratory failure, call <strong>1122</strong> or immediately report to an emergency triage department.
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                marginBottom: '22px',
                padding: '10px 12px',
                backgroundColor: 'var(--bg-tertiary)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <input
                id="warning-consent"
                type="checkbox"
                checked={warningAgreed}
                onChange={(e) => setWarningAgreed(e.target.checked)}
                style={{ width: '18px', height: '18px', marginTop: '2px', cursor: 'pointer' }}
              />
              <label
                htmlFor="warning-consent"
                style={{ fontSize: '0.8125rem', color: 'var(--text-primary)', fontWeight: 600, cursor: 'pointer', lineHeight: '1.4' }}
              >
                I understand that this system provides educational medical guidance and agree to the platform safety protocols.
              </label>
            </div>

            <button
              onClick={handleAcceptWarning}
              disabled={!warningAgreed}
              className="btn-primary"
              style={{
                width: '100%',
                padding: '12px',
                fontSize: '0.9375rem',
              }}
            >
              <span>Accept Terms & Access Dashboard</span>
              <IconArrowRight size={16} />
            </button>
          </div>
        </div>
      )}
    </Layout>
  );
}
