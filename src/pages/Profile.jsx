import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Layout from '../components/Layout';
import {
  IconUser,
  IconEdit,
  IconCheck,
  IconAlert,
  IconShield,
  IconPlus,
  IconUpload,
  IconClose
} from '../components/Icons';

export default function Profile() {
  const navigate = useNavigate();
  const { currentUser, userProfile, updateUserProfile } = useAuth();

  // Form States initialized from Firestore profile
  const [name, setName] = useState(userProfile?.name || 'Patient');
  const [isEditingName, setIsEditingName] = useState(false);
  const [age, setAge] = useState(userProfile?.age || '');
  const [gender, setGender] = useState(userProfile?.gender || '');
  const [bloodGroup, setBloodGroup] = useState(userProfile?.bloodGroup || '');
  const [allergies, setAllergies] = useState(userProfile?.allergies || 'None');
  const [profilePic, setProfilePic] = useState(userProfile?.profilePic || '');

  const [isSaving, setIsSaving] = useState(false);
  const [showSaveModal, setShowSaveModal] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ text: '', type: '' });

  // Synchronize local states when userProfile updates
  useEffect(() => {
    if (userProfile) {
      if (userProfile.name !== undefined) setName(userProfile.name || 'Patient');
      if (userProfile.age !== undefined) setAge(userProfile.age || '');
      if (userProfile.gender !== undefined) setGender(userProfile.gender || '');
      if (userProfile.bloodGroup !== undefined) setBloodGroup(userProfile.bloodGroup || '');
      if (userProfile.allergies !== undefined) setAllergies(userProfile.allergies || 'None');
      if (userProfile.profilePic !== undefined) setProfilePic(userProfile.profilePic || '');
    }
  }, [userProfile]);

  // Handle local image upload with automatic compression so it stays well under Firestore 1MB limit
  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setStatusMessage({ text: 'Image file size must be less than 5MB.', type: 'error' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 360;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        setProfilePic(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = () => setProfilePic(reader.result);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  // Save profile directly to Firestore
  const handleSaveProfile = async (e) => {
    if (e) e.preventDefault();
    setStatusMessage({ text: '', type: '' });
    setIsSaving(true);

    try {
      await updateUserProfile({
        name: name.trim() || 'Patient',
        age: age,
        gender: gender,
        bloodGroup: bloodGroup,
        allergies: allergies.trim() || 'None',
        profilePic: profilePic || null,
      });

      // Synchronize localStorage for instant chatbot prompt injection
      localStorage.setItem('aiMedicalUserName', name.trim() || 'Patient');
      localStorage.setItem(`aiMedical_Allergies_${currentUser.email}`, allergies.trim() || 'None');

      setIsEditingName(false);
      setShowSaveModal(true);
    } catch (err) {
      console.error('Error saving profile to Firestore:', err);
      setStatusMessage({ text: 'Failed to update profile: ' + err.message, type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const initials = (name || 'PA').slice(0, 2).toUpperCase();

  return (
    <Layout title="Patient Health Profile">
      <div style={{ padding: '30px 24px', maxWidth: '800px', margin: '0 auto', width: '100%' }}>

        {/* Status Message */}
        {statusMessage.text && (
          <div
            style={{
              padding: '12px 18px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '20px',
              fontSize: '0.875rem',
              fontWeight: 600,
              backgroundColor: statusMessage.type === 'error' ? 'var(--danger-bg)' : 'var(--success-bg)',
              color: statusMessage.type === 'error' ? 'var(--danger)' : 'var(--success)',
              border: `1px solid ${statusMessage.type === 'error' ? 'var(--danger)' : 'var(--success)'}`,
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            {statusMessage.type === 'error' ? <IconAlert size={18} /> : <IconCheck size={18} />}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Profile Identity Card */}
        <div
          className="card"
          style={{
            padding: '28px',
            marginBottom: '24px',
            display: 'flex',
            alignItems: 'center',
            gap: '24px',
            flexWrap: 'wrap',
          }}
        >
          {/* Avatar with upload badge */}
          <div style={{ position: 'relative' }}>
            <div
              style={{
                width: '84px',
                height: '84px',
                borderRadius: 'var(--radius-full)',
                backgroundColor: 'var(--bg-tertiary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '2px solid var(--border-default)',
                overflow: 'hidden',
                color: 'var(--accent-primary)',
                fontWeight: 800,
                fontSize: '1.5rem',
              }}
            >
              {profilePic ? (
                <img
                  src={profilePic}
                  alt="Profile"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>

            <label
              htmlFor="photo-upload"
              style={{
                position: 'absolute',
                bottom: -2,
                right: -2,
                backgroundColor: 'var(--accent-primary)',
                color: '#ffffff',
                width: '28px',
                height: '28px',
                borderRadius: 'var(--radius-full)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                border: '2px solid var(--bg-secondary)',
                boxShadow: 'var(--shadow-sm)',
              }}
              title="Upload Photo"
            >
              <IconUpload size={14} />
            </label>
            <input
              id="photo-upload"
              type="file"
              accept="image/*"
              onChange={handleImageChange}
              style={{ display: 'none' }}
            />
          </div>

          {/* Details & In-Place Name Editor */}
          <div style={{ flex: 1, minWidth: '220px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              {isEditingName ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && setIsEditingName(false)}
                    autoFocus
                    style={{
                      fontSize: '1.1rem',
                      fontWeight: 700,
                      padding: '4px 10px',
                      maxWidth: '220px',
                    }}
                  />
                  <button
                    onClick={() => setIsEditingName(false)}
                    className="btn-icon"
                    style={{ color: 'var(--success)' }}
                    title="Confirm Name"
                  >
                    <IconCheck size={16} />
                  </button>
                </div>
              ) : (
                <>
                  <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
                    {name}
                  </h2>
                  <button
                    onClick={() => setIsEditingName(true)}
                    className="btn-icon"
                    style={{ width: '28px', height: '28px', color: 'var(--text-tertiary)' }}
                    title="Edit Name"
                  >
                    <IconEdit size={14} />
                  </button>
                </>
              )}
            </div>

            <p style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)', margin: '0 0 10px 0' }}>
              {currentUser?.email}
            </p>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <span className="badge badge-green">Verified Account</span>
              <span className="badge badge-blue">Protected by Firestore Rules</span>
            </div>
          </div>
        </div>

        {/* Clinical Profile Settings Form */}
        <div className="card" style={{ padding: '28px' }}>
          <div style={{ marginBottom: '20px' }}>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: '0 0 4px 0' }}>
              Clinical Attributes & Medication Safety
            </h3>
            <p style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)', margin: 0 }}>
              These parameters are automatically injected into the Clinical AI engine to screen for contraindications and personalize symptom assessment.
            </p>
          </div>

          <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  Patient Age
                </label>
                <input
                  type="number"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="e.g. 28"
                />
              </div>

              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  Biological Sex / Gender
                </label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                >
                  <option value="">Select option...</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other / Non-specified</option>
                </select>
              </div>

              <div>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  ABO Blood Group
                </label>
                <select
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                >
                  <option value="">Select blood group...</option>
                  <option value="A+">A+</option>
                  <option value="A-">A-</option>
                  <option value="B+">B+</option>
                  <option value="B-">B-</option>
                  <option value="O+">O+</option>
                  <option value="O-">O-</option>
                  <option value="AB+">AB+</option>
                  <option value="AB-">AB-</option>
                </select>
              </div>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '6px' }}>
                <label style={{ fontSize: '0.8125rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                  Known Drug Allergies & Clinical Contraindications
                </label>
                <span style={{ fontSize: '0.6875rem', color: 'var(--accent-primary)', fontWeight: 600 }}>
                  Active Contraindication Filter
                </span>
              </div>
              <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)', margin: '0 0 8px 0' }}>
                Specify any medications or substances you have adverse reactions to (e.g., Penicillin, Aspirin, Ibuprofen, Sulfa drugs).
              </p>
              <textarea
                value={allergies}
                onChange={(e) => setAllergies(e.target.value)}
                placeholder="e.g. Penicillin, Paracetamol, Codeine"
                rows="3"
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
              <button
                type="submit"
                disabled={isSaving}
                className="btn-primary"
                style={{ minWidth: '180px' }}
              >
                {isSaving ? 'Updating Profile...' : 'Save Health Profile'}
              </button>
            </div>
          </form>
        </div>

      </div>

      {/* Save Success Modal */}
      {showSaveModal && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ maxWidth: '380px', textAlign: 'center' }}>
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
                margin: '0 auto 16px auto',
              }}
            >
              <IconCheck size={26} />
            </div>

            <h3 style={{ fontSize: '1.125rem', fontWeight: 800, margin: '0 0 8px 0' }}>
              Profile Updated
            </h3>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '22px', lineHeight: '1.5' }}>
              Your clinical attributes and allergy contraindications have been saved securely to cloud storage.
            </p>

            <button
              onClick={() => setShowSaveModal(false)}
              className="btn-primary"
              style={{ width: '100%' }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </Layout>
  );
}