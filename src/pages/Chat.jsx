import React, { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { useAuth } from '../context/AuthContext';
import { db } from '../firebase';
import {
  collection,
  onSnapshot,
} from 'firebase/firestore';
import {
  BACKEND_URL,
  fetchChatsFromBackend,
  mergeRecordsById,
  readLocalCache,
  writeLocalCache,
  toMillis,
  saveChatEverywhere,
  renameChatEverywhere,
  deleteChatEverywhere,
} from '../utils/storageSync';
import {
  speakResponse,
  stopSpeaking,
  startSpeechRecognition,
  stopSpeechRecognition
} from '../utils/speech';
import Layout from '../components/Layout';
import ConsultationReport from '../components/ConsultationReport';
import { extractReports, extractDigitalLft } from '../utils/extractReports';
import { relatedMedicalReading } from '../utils/medicalReading';
import {
  IconPlus,
  IconChat,
  IconSend,
  IconMic,
  IconMicOff,
  IconVolume,
  IconVolumeOff,
  IconEdit,
  IconTrash,
  IconCheck,
  IconClose,
  IconAlert,
  IconPhone,
  IconStethoscope,
  IconUser,
  IconArrowLeft
} from '../components/Icons';

export default function Chat() {
  const location = useLocation();
  const { currentUser, userProfile } = useAuth();

  const userDisplayName = userProfile?.name || localStorage.getItem('aiMedicalUserName') || 'Patient';
  const userAllergies =
    userProfile?.allergies ||
    (currentUser?.email ? localStorage.getItem(`aiMedical_Allergies_${currentUser.email}`) : null) ||
    'None';

  const defaultGreetingText = `Hello ${userDisplayName}. I am your Clinical AI Assistant. Please describe your symptoms or medical concern in English or Roman Urdu.`;
  const defaultMsg = {
    sender: 'ai',
    text: defaultGreetingText,
  };

  // Chat State (empty array renders defaultGreetingText dynamically until a chat starts)
  const [messages, setMessages] = useState([]);
  const [chatHistory, setChatHistory] = useState([]);
  const [chatSearch, setChatSearch] = useState('');
  const [currentChatId, setCurrentChatId] = useState(null);
  const [inputText, setInputText] = useState(() => typeof location.state?.assessmentDraft === 'string' ? location.state.assessmentDraft : '');
  const [isTyping, setIsTyping] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [showReport, setShowReport] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState([]);
  const [reportDraft, setReportDraft] = useState('');
  const [labMarkers, setLabMarkers] = useState([]);
  const [comparisonNotice, setComparisonNotice] = useState('');
  const [reportQuestion, setReportQuestion] = useState('');
  const [reportStatus, setReportStatus] = useState('');
  const fileInputRef = useRef(null);
  const openedStateChatRef = useRef(null);

  // Modals & Editing State
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [chatToDelete, setChatToDelete] = useState(null);
  const [editingChatId, setEditingChatId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Emergency State
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [emergencyMsgText, setEmergencyMsgText] = useState('');

  // Voice Input (Speech-to-Text) State
  const [isListening, setIsListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState('en-US'); // 'en-US' or 'ur-PK'
  const [voiceError, setVoiceError] = useState('');

  // Voice Output (Text-to-Speech) State
  const [speakingMsgIdx, setSpeakingMsgIdx] = useState(null);

  const messagesEndRef = useRef(null);

  // Auto-scroll on new message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  // Load & sync chat conversations from local cache, Backend SQLite, and Firestore real-time listener
  useEffect(() => {
    if (!currentUser) {
      setChatHistory([]);
      return;
    }

    let isMounted = true;
    const cached = readLocalCache(currentUser, 'chats', []);
    if (cached.length > 0) {
      setChatHistory(cached);
    }

    let backendChats = [];
    fetchChatsFromBackend(currentUser).then((beList) => {
      if (!isMounted || !beList.length) return;
      backendChats = beList;
      setChatHistory((prev) => {
        const merged = mergeRecordsById(prev, beList, 'updatedAt');
        writeLocalCache(currentUser, 'chats', merged);
        return merged;
      });
    });

    const chatsRef = collection(db, 'profiles', currentUser.uid, 'chats');
    const unsubscribe = onSnapshot(
      chatsRef,
      (snapshot) => {
        if (!isMounted) return;
        const fsList = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        }));
        setChatHistory((prev) => {
          const merged = mergeRecordsById(fsList, mergeRecordsById(backendChats, prev, 'updatedAt'), 'updatedAt');
          writeLocalCache(currentUser, 'chats', merged);
          return merged;
        });
      },
      (err) => {
        console.error('Error syncing chats from Firestore:', err);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [currentUser]);

  // Open specific chat if navigated from Dashboard with state.chatId
  useEffect(() => {
    const targetId = location.state?.chatId;
    if (targetId && openedStateChatRef.current !== targetId && chatHistory.length > 0) {
      const target = chatHistory.find((c) => c.id === targetId);
      if (target) {
        openedStateChatRef.current = targetId;
        setMessages(Array.isArray(target.savedChat) && target.savedChat.length > 0 ? target.savedChat : [{ sender: 'ai', text: defaultGreetingText }]);
        setCurrentChatId(target.id);
      }
    }
  }, [location.state, chatHistory, defaultGreetingText]);

  // Clean up speech recognition & synthesis when component unmounts
  useEffect(() => {
    return () => {
      stopSpeaking();
      stopSpeechRecognition();
    };
  }, []);

  // ── DELETE CHAT LOGIC ────────────────────────────────────────────────────────
  const handleDeleteClick = (id, e) => {
    e.stopPropagation();
    setChatToDelete(id);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (chatToDelete !== null && currentUser) {
      try {
        await deleteChatEverywhere(db, currentUser, chatToDelete);
        setChatHistory(prev => {
          const filtered = prev.filter(c => c.id !== chatToDelete);
          writeLocalCache(currentUser, 'chats', filtered);
          return filtered;
        });
        if (currentChatId === chatToDelete) {
          setMessages([]);
          setCurrentChatId(null);
        }
      } catch (err) {
        console.error('Error deleting chat:', err);
      }
    }
    setShowDeleteModal(false);
    setChatToDelete(null);
  };

  // ── EDIT TITLE LOGIC ─────────────────────────────────────────────────────────
  const startEditing = (id, currentTitle, e) => {
    e.stopPropagation();
    setEditingChatId(id);
    setEditingTitle(currentTitle);
  };

  const saveEdit = async (id, e) => {
    if (e) e.stopPropagation();
    if (editingTitle.trim() !== '' && currentUser) {
      const newTitle = editingTitle.trim();
      try {
        await renameChatEverywhere(db, currentUser, id, newTitle);
        setChatHistory(prev => {
          const updated = prev.map(c => c.id === id ? { ...c, title: newTitle, updatedAt: Date.now() } : c);
          writeLocalCache(currentUser, 'chats', updated);
          return updated;
        });
      } catch (err) {
        console.error('Error renaming chat:', err);
      }
      setEditingChatId(null);
    }
  };

  const cancelEdit = (e) => {
    if (e) e.stopPropagation();
    setEditingChatId(null);
  };

  // ── EXTRACT INTERACTIVE OPTIONS (A-E or 1-5) ──────────────────────────────────
  const extractOptions = (text) => {
    if (!text) return [];
    const lines = text.split('\n');
    const options = [];
    lines.forEach(line => {
      const trimmed = line.trim();
      if (/^[A-E][\)\.]\s/.test(trimmed) && !trimmed.includes('?')) {
        options.push(trimmed);
      }
    });
    return options;
  };

  // ── CONSULTATION API CALL ─────────────────────────────────────────────────────
  const getAIResponse = async (userMessageText, currentMessagesList, chatId) => {
    try {
      const conversationHistory = currentMessagesList.map(m => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        content: m.text
      }));

      const response = await fetch(`${BACKEND_URL}/api/consultation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symptoms: userMessageText,
          allergies: userAllergies,
          conversation: conversationHistory,
          user_email: currentUser?.email || '',
          user_uid: currentUser?.uid || '',
          chat_id: chatId || '',
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.detail || `Server error ${response.status}`);
      }

      const data = await response.json();
      return { text: data.ai_response, source: data.source };
    } catch (error) {
      console.error('Backend error:', error.message);
      return {
        text: `Unable to connect to clinical engine.\n\nPlease check your internet connection and try again.\nDetails: ${error.message}`,
        source: 'error'
      };
    }
  };

  const startNewChat = () => {
    stopSpeaking();
    setMessages([]);
    setCurrentChatId(null);
    setInputText('');
    setSaveNotice('');
    setAttachedFiles([]); setReportDraft(''); setLabMarkers([]); setReportQuestion(''); setReportStatus('');
  };

  const persistChatState = async (chatIdToSave, titleToSave, msgsToSave) => {
    if (!currentUser) return;
    const updatedChatObj = {
      id: chatIdToSave,
      title: titleToSave,
      savedChat: msgsToSave,
      updatedAt: Date.now(),
    };

    setChatHistory(prev => {
      const merged = mergeRecordsById([updatedChatObj], prev, 'updatedAt');
      writeLocalCache(currentUser, 'chats', merged);
      return merged;
    });

    const result = await saveChatEverywhere(db, currentUser, updatedChatObj);
    if (!result.firestoreOk && !result.backendOk) {
      setSaveNotice('Saved locally in browser cache. Cloud/database sync pending.');
    } else {
      setSaveNotice('');
    }
  };

  // ── SEND MESSAGE & SAVE TO FIRESTORE + SQLITE ────────────────────────────────
  const sendMsg = async (textToSend) => {
    const queryText = textToSend || inputText;
    if (attachedFiles.length && !textToSend && !isTyping) {
      const files = attachedFiles;
      setIsTyping(true); setReportStatus('Preparing report...');
      try {
        const digital = files.length === 1 ? await extractDigitalLft(files[0], currentUser) : null;
        if (digital) {
          const labels = {total_bilirubin:'Total Bilirubin',alt_sgpt:'ALT',ast_sgot:'AST',alkaline_phosphatase:'Alkaline Phosphatase',gamma_gt:'GGT',total_protein:'Total Protein',albumin:'Albumin',globulin:'Globulin',ag_ratio:'A/G Ratio'};
          setLabMarkers(digital.readings.map(reading => ({marker_name:labels[reading.canonical_name],raw_label:reading.raw_test_name,value:reading.current_value,unit:reading.unit,reference_range:reading.reference_range,is_clear:!reading.needs_verification,needs_user_confirmation:true,review_reasons:reading.reason ? [reading.reason] : [],previous_value:reading.previous_value,confirmed:false})));
          setComparisonNotice(`Digital PDF table extracted${digital.report_date ? ` (report date ${digital.report_date})` : ''}. Verify current and previous values against the original.`);
          setReportDraft('Digital PDF table'); setReportQuestion(queryText.trim()); setAttachedFiles([]); setReportStatus('');
          return;
        }
        const extractedText = await extractReports(files, setReportStatus, {user:currentUser});
        const text = extractedText.text;
        setComparisonNotice('OCR can misread digits or merge columns. Check every result against the original report.');
        const token = await currentUser.getIdToken();
        const extracted = await fetch(`${BACKEND_URL}/api/lab-extract`, {method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({text,ocr_confidence:extractedText.ocrConfidence,ocr_pages:extractedText.ocrPages})});
        const data = await extracted.json().catch(() => ({}));
        if (!extracted.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not extract results.');
        if (data.ocr_columns_incomplete) setComparisonNotice('Some page columns could not be identified; OCR used a less reliable text fallback. Check every value against the original.');
        if (!data.markers?.length) throw new Error('No supported LFT rows found. Check the original report; other panels are not yet supported.');
        setLabMarkers(data.markers.map(marker => ({...marker, reviewCrop:extractedText.reviewCrops?.[marker.crop_id] || null, confirmed:false})));
        setReportDraft(text); setReportQuestion(queryText.trim()); setAttachedFiles([]);
        setReportStatus('');
      } catch (error) { setReportStatus(error.message || 'Could not read the report. Please try again.'); }
      finally { setIsTyping(false); }
      return;
    }
    if (reportDraft) return;
    if (!queryText.trim() || isTyping) return;
    const text = queryText.trim();

    stopSpeaking();
    setSpeakingMsgIdx(null);

    let chatIdToSave = currentChatId;
    let titleToSave = text.length > 28 ? text.substring(0, 28) + '...' : text;
    if (chatIdToSave !== null) {
      const existing = chatHistory.find(c => c.id === chatIdToSave);
      if (existing?.title) titleToSave = existing.title;
    } else {
      chatIdToSave = 'chat_' + Date.now();
      setCurrentChatId(chatIdToSave);
    }

    const baseMessages = messages.length > 0 ? messages : [defaultMsg];
    const updatedMessages = [...baseMessages, { sender: 'user', text }];
    setMessages(updatedMessages);
    if (!textToSend) setInputText('');
    setIsTyping(true);

    // Save user message immediately so progress is never lost mid-request
    await persistChatState(chatIdToSave, titleToSave, updatedMessages);

    const aiReplyObj = await getAIResponse(text, updatedMessages, chatIdToSave);
    const finalMessages = [...updatedMessages, { sender: 'ai', text: aiReplyObj.text, ...(aiReplyObj.source === 'error' ? { isError: true } : {}) }];

    setIsTyping(false);
    setMessages(finalMessages);

    // Emergency detection trigger
    if (aiReplyObj.source && aiReplyObj.source.startsWith('emergency_')) {
      setEmergencyMsgText(aiReplyObj.text);
      setShowEmergencyModal(true);
    }

    await persistChatState(chatIdToSave, titleToSave, finalMessages);
  };

  const confirmReport = async () => {
    if (!reportDraft.trim() || isTyping || !currentUser) return;
    const missing = labMarkers.filter(marker => !marker.confirmed || !/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(String(marker.value ?? '').trim()) || !Number.isFinite(Number(marker.value)) || (!marker.unit?.trim() && marker.marker_name !== 'A/G Ratio'));
    if (!labMarkers.length || missing.length) { setReportStatus(`Before continuing, check the value and unit and tick “I checked” for: ${missing.map(marker => marker.marker_name).join(', ') || 'each result'}. You can also remove a result.`); return; }
    if (labMarkers.some(marker => marker.source_excerpt && String(marker.value).split('.')[0].length >= 4 && !marker.valueEdited)) { setReportStatus('A long OCR value may include a red arrow. Re-enter the value from the original report before continuing.'); return; }
    const question = reportQuestion;
    setIsTyping(true); setReportStatus('Preparing your answer...');
    try {
      const token = await currentUser.getIdToken();
      const response = await fetch(`${BACKEND_URL}/api/lab-analyze`, {
        method:'POST', headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
        body:JSON.stringify({markers:labMarkers.map(({confirmed,previous_value,reviewCrop,crop_id,valueEdited,...marker}) => ({...marker,value:Number(marker.value),is_clear:true,needs_user_confirmation:false})), confirmed:true, question, language:voiceLang === 'ur-PK' ? 'ur' : 'en'})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Report service unavailable.');
      const chatId = currentChatId || `chat_${Date.now()}`;
      const title = chatHistory.find(chat => chat.id === chatId)?.title || 'Test report discussion';
      const updated = [...(messages.length ? messages : [defaultMsg]), {sender:'user', text:question || 'Please explain my test report.'}, {sender:'ai', text:data.explanation || 'No explanation returned.'}];
      setCurrentChatId(chatId); setMessages(updated); setInputText(''); setReportDraft(''); setLabMarkers([]); setReportQuestion(''); setReportStatus('');
      await persistChatState(chatId, title, updated);
    } catch(error) { setReportStatus(error.message || 'Could not send your report.'); }
    finally { setIsTyping(false); }
  };

  // ── VOICE INPUT (SPEECH-TO-TEXT) ─────────────────────────────────────────────
  const toggleListening = async () => {
    setVoiceError('');
    if (isListening) {
      await stopSpeechRecognition();
      setIsListening(false);
    } else {
      setIsListening(true);
      const existingText = inputText.trim();
      await startSpeechRecognition({
        lang: voiceLang,
        onResult: (transcript) => {
          setInputText([existingText, transcript].filter(Boolean).join(' '));
        },
        onError: (err) => {
          setVoiceError(err);
          setIsListening(false);
        },
        onEnd: () => {
          setIsListening(false);
        }
      });
    }
  };

  // ── VOICE OUTPUT (TEXT-TO-SPEECH) ────────────────────────────────────
  const handleToggleSpeak = async (idx, text) => {
    if (speakingMsgIdx === idx) {
      await stopSpeaking();
      setSpeakingMsgIdx(null);
    } else {
      setSpeakingMsgIdx(idx);
      const isUrdu = text.includes('Main ek Medical') || text.includes('Bimari') || text.includes('Dawai') || text.includes('bukhar') || text.includes('dard');
      await speakResponse(text, isUrdu ? 'roman_urdu' : 'english', () => {
        setSpeakingMsgIdx(null);
      });
    }
  };

  // ── HIGH-END SIDEBAR EXTRA: NEW CONSULTATION & RECENT RECORDS ──────────
  const sidebarConsultationList = (closeSidebar) => (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', minHeight: 0, boxSizing: 'border-box' }}>
      
      {/* Primary Action Button */}
      <button
        onClick={() => { startNewChat(); closeSidebar(); }}
        className="btn-primary"
        style={{
          width: '100%',
          padding: '10px 14px',
          justifyContent: 'center',
          gap: '8px',
          fontSize: '0.8125rem',
          marginBottom: '12px',
          borderRadius: 'var(--radius-md)',
          boxShadow: 'var(--shadow-sm)',
        }}
      >
        <IconPlus size={16} />
        <span>New Consultation</span>
      </button>

      {/* History Section Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 6px 6px' }}>
        <span style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Recent Consultations
        </span>
        <span
          style={{
            fontSize: '0.6875rem',
            color: 'var(--text-tertiary)',
            backgroundColor: 'var(--bg-tertiary)',
            padding: '2px 6px',
            borderRadius: 'var(--radius-full)',
            fontWeight: 700,
          }}
        >
          {chatHistory.length}
        </span>
      </div>

      <input className="chat-history-search" type="search" aria-label="Search consultations" placeholder="Search consultations" value={chatSearch} onChange={event => setChatSearch(event.target.value)} />
      {/* Keep long histories scrollable within the sidebar. */}
      <div
        style={{
          flex: '1 1 auto',
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '4px',
          paddingRight: '2px',
        }}
      >
        {chatHistory.filter(chat => (chat.title || '').toLowerCase().includes(chatSearch.toLowerCase().trim())).length === 0 ? (
          <div style={{ padding: '24px 10px', textAlign: 'center', color: 'var(--text-tertiary)', fontSize: '0.75rem' }}>
            {chatSearch ? 'No matching consultations.' : 'No recorded sessions.'}
          </div>
        ) : (
          chatHistory.filter(chat => (chat.title || '').toLowerCase().includes(chatSearch.toLowerCase().trim())).map((chat) => {
            const isSelected = currentChatId === chat.id;
            return (
              <div
                key={chat.id}
                onClick={() => {
                  if (editingChatId !== chat.id) {
                    setAttachedFiles([]); setReportDraft(''); setLabMarkers([]); setReportQuestion(''); setReportStatus('');
                    setMessages(Array.isArray(chat.savedChat) && chat.savedChat.length > 0 ? chat.savedChat : [defaultMsg]);
                    setCurrentChatId(chat.id);
                    closeSidebar();
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 10px',
                  minHeight: '40px',
                  flexShrink: 0,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: isSelected ? 'var(--bg-active)' : 'transparent',
                  border: isSelected ? '1px solid var(--border-focus)' : '1px solid transparent',
                  cursor: 'pointer',
                  transition: 'background var(--transition-fast)',
                  boxSizing: 'border-box',
                }}
                onMouseEnter={(e) => {
                  if (!isSelected) e.currentTarget.style.backgroundColor = 'var(--bg-hover)';
                }}
                onMouseLeave={(e) => {
                  if (!isSelected) e.currentTarget.style.backgroundColor = 'transparent';
                }}
              >
                {editingChatId === chat.id ? (
                  <div
                    style={{ display: 'flex', width: '100%', alignItems: 'center', gap: '6px' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveEdit(chat.id);
                        if (e.key === 'Escape') cancelEdit();
                      }}
                      autoFocus
                      style={{
                        padding: '4px 8px',
                        fontSize: '0.75rem',
                        height: '28px',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    />
                    <button
                      onClick={(e) => saveEdit(chat.id, e)}
                      style={{ padding: '4px', color: 'var(--success)' }}
                      title="Save title"
                    >
                      <IconCheck size={14} />
                    </button>
                    <button
                      onClick={(e) => cancelEdit(e)}
                      style={{ padding: '4px', color: 'var(--text-tertiary)' }}
                      title="Cancel"
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        minWidth: 0,
                        flex: 1,
                      }}
                    >
                      <IconChat size={14} style={{ color: isSelected ? 'var(--accent-primary)' : 'var(--text-tertiary)', flexShrink: 0 }} />
                      <span
                        style={{
                          fontSize: '0.8125rem',
                          color: isSelected ? 'var(--accent-primary)' : 'var(--text-secondary)',
                          fontWeight: isSelected ? 600 : 500,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          lineHeight: '1.4',
                        }}
                      >
                        {chat.title}
                      </span>
                      <small className="chat-history-date">{toMillis(chat.updatedAt || chat.createdAt) ? new Date(toMillis(chat.updatedAt || chat.createdAt)).toLocaleDateString() : 'Recent'}</small>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                      <button
                        onClick={(e) => startEditing(chat.id, chat.title, e)}
                        style={{
                          padding: '4px',
                          color: 'var(--text-tertiary)',
                          borderRadius: '4px',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                        title="Rename Consultation"
                        onMouseEnter={(e) => e.currentTarget.style.color = 'var(--text-primary)'}
                        onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-tertiary)'}
                      >
                        <IconEdit size={13} />
                      </button>
                      <button
                        onClick={(e) => handleDeleteClick(chat.id, e)}
                        style={{
                          padding: '4px',
                          color: 'var(--text-tertiary)',
                          borderRadius: '4px',
                          display: 'flex',
                          alignItems: 'center',
                        }}
                        title="Delete Consultation"
                        onMouseEnter={(e) => e.currentTarget.style.color = 'var(--danger)'}
                        onMouseLeave={(e) => e.currentTarget.style.color = 'var(--text-tertiary)'}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <Layout title="Clinical Consultation" sidebarExtra={sidebarConsultationList}>
      <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - var(--header-height))', overflow: 'hidden' }}>
        <div className="consultation-report-bar">
          <span>Keep a summary of this consultation</span>
          <button type="button" className="btn-secondary" onClick={() => setShowReport(true)} disabled={isTyping || !messages.some(m => m.sender === 'user') || !messages.some((m, i) => i > 0 && m.sender === 'ai')}>
            Create report
          </button>
        </div>
        {/* Messages Stream Container */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '28px 24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
          }}
        >
          {(messages.length > 0 ? messages : [defaultMsg]).map((msg, idx) => {
            const isUser = msg.sender === 'user';
            const options = !isUser ? extractOptions(msg.text) : [];
            const isSpeakingThis = speakingMsgIdx === idx;

            return (
              <div
                key={idx}
                style={{
                  display: 'flex',
                  justifyContent: isUser ? 'flex-end' : 'flex-start',
                  gap: '12px',
                  maxWidth: '860px',
                  width: '100%',
                  margin: '0 auto',
                }}
              >
                {/* AI Assistant Stethoscope Icon */}
                {!isUser && (
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--accent-gradient)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#ffffff',
                      flexShrink: 0,
                      marginTop: '2px',
                      boxShadow: 'var(--shadow-sm)',
                    }}
                  >
                    <IconStethoscope size={18} />
                  </div>
                )}

                {/* Message Bubble Container */}
                <div
                  style={{
                    maxWidth: '80%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isUser ? 'flex-end' : 'flex-start',
                  }}
                >
                  <div
                    style={{
                      padding: '14px 18px',
                      borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                      backgroundColor: isUser ? 'var(--bg-bubble-user)' : 'var(--bg-bubble-ai)',
                      color: isUser ? '#ffffff' : 'var(--text-primary)',
                      border: isUser ? 'none' : '1px solid var(--border-default)',
                      boxShadow: 'var(--shadow-sm)',
                      fontSize: '0.9375rem',
                      lineHeight: '1.6',
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                    }}
                  >
                    {isUser ? msg.text : <div className="assistant-message">{msg.text.split(/\r?\n/).map((line, lineIndex) => {
                      const heading = line.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/^[\s*#]+|[*#]+$/g, '').trim();
                      const isHeading = /^(diagnosis\s*\/\s*condition|preliminary relief\s*\/\s*condition|description|recommended medicines|recommended lab tests|precautions|important medical advice)\b/i.test(heading) && heading.length < 100;
                      if (/^[-\s─━═_]+$/u.test(line)) return null;
                      return <div className={isHeading ? 'assistant-heading' : 'assistant-line'} key={lineIndex}>{isHeading ? heading : line || '\u00a0'}</div>;
                    })}</div>}

                    {!isUser && idx > 0 && !msg.isError && messages[idx - 1]?.sender === 'user' && (
                      <details className="medical-reading">
                        <summary>Related medical reading</summary>
                        <p>These links are suggested for further reading. They were not used to generate or verify this answer.</p>
                        <ul>{relatedMedicalReading(messages[idx - 1].text).map(link => (
                          <li key={link.url}><a href={link.url} target={Capacitor.isNativePlatform() ? "_self" : "_blank"} rel="noopener noreferrer">{link.title} — MedlinePlus <span aria-hidden="true">↗</span></a></li>
                        ))}</ul>
                      </details>
                    )}

                    {/* Text-to-Speech Playback Toggle */}
                    {!isUser && idx > 0 && (
                      <div
                        style={{
                          marginTop: '12px',
                          paddingTop: '10px',
                          borderTop: '1px solid var(--border-light)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '8px',
                        }}
                      >
                        <button
                          onClick={() => handleToggleSpeak(idx, msg.text)}
                          className="btn-secondary"
                          style={{
                            padding: '4px 10px',
                            fontSize: '0.75rem',
                            borderRadius: 'var(--radius-sm)',
                            gap: '6px',
                            color: isSpeakingThis ? 'var(--danger)' : 'var(--text-secondary)',
                          }}
                        >
                          {isSpeakingThis ? <IconVolumeOff size={14} /> : <IconVolume size={14} />}
                          <span>{isSpeakingThis ? 'Stop Audio' : 'Audio Playback'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Interactive Option Chips (A-E or 1-5) */}
                  {options.length > 0 && (
                    <div
                      style={{
                        marginTop: '10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        width: '100%',
                      }}
                    >
                      <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-tertiary)' }}>
                        Select Clinical Response:
                      </span>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                        {options.map((opt, optIdx) => (
                          <button
                            key={optIdx}
                            onClick={() => sendMsg(opt)}
                            disabled={isTyping}
                            className="btn-secondary"
                            style={{
                              padding: '6px 12px',
                              fontSize: '0.8125rem',
                              borderRadius: 'var(--radius-full)',
                              borderColor: 'var(--border-default)',
                              backgroundColor: 'var(--bg-secondary)',
                            }}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* User Avatar */}
                {isUser && (
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-tertiary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-secondary)',
                      flexShrink: 0,
                      marginTop: '2px',
                      border: '1px solid var(--border-default)',
                    }}
                  >
                    <IconUser size={16} />
                  </div>
                )}
              </div>
            );
          })}

          {/* Typing Indicator */}
          {isTyping && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                maxWidth: '860px',
                width: '100%',
                margin: '0 auto',
              }}
            >
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--accent-gradient)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#ffffff',
                  flexShrink: 0,
                }}
              >
                <IconStethoscope size={18} />
              </div>
              <div
                style={{
                  padding: '12px 18px',
                  borderRadius: '16px 16px 16px 4px',
                  backgroundColor: 'var(--bg-bubble-ai)',
                  border: '1px solid var(--border-default)',
                  boxShadow: 'var(--shadow-sm)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                }}
              >
                <span style={{ fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
                  Processing clinical symptom evaluation
                </span>
                <div className="typing-dots">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar Area */}
        <div
          style={{
            padding: '16px 24px',
            borderTop: '1px solid var(--border-default)',
            backgroundColor: 'var(--bg-secondary)',
          }}
        >
          {saveNotice && (
            <div
              style={{
                maxWidth: '860px',
                margin: '0 auto 8px auto',
                padding: '6px 12px',
                backgroundColor: 'var(--bg-tertiary)',
                color: 'var(--warning)',
                border: '1px solid var(--warning)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '0.75rem',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <IconAlert size={14} />
              <span>{saveNotice}</span>
            </div>
          )}
          {voiceError && (
            <div
              style={{
                maxWidth: '860px',
                margin: '0 auto 8px auto',
                padding: '6px 12px',
                backgroundColor: 'var(--danger-bg)',
                color: 'var(--danger)',
                borderRadius: 'var(--radius-sm)',
                fontSize: '0.75rem',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <IconAlert size={14} />
              <span>Voice input: {voiceError}</span>
            </div>
          )}

          {(attachedFiles.length > 0 || reportStatus || reportDraft) && <div className="lab-review-panel" tabIndex={0} aria-label="Report review" style={{maxWidth:'860px',margin:'0 auto 8px',padding:'10px',border:'1px solid var(--border-default)',borderRadius:'var(--radius-md)',background:'var(--bg-secondary)'}}>
            {attachedFiles.length > 0 && <div>Attached: {attachedFiles.map(file => file.name).join(', ')} <button type="button" onClick={() => {setAttachedFiles([]); setReportStatus('');}} disabled={isTyping} aria-label="Remove attached files">Remove</button><div style={{fontSize:'0.75rem'}}>PDFs, scanned pages and extracted text are sent to MedAssist for processing. Confirmed results are sent to Groq for explanation.</div></div>}
            {reportStatus && !reportDraft && <div role="status">{reportStatus}</div>}
            {reportDraft && <div><p>{comparisonNotice}</p><p>Check each result against the original report. Correct mistakes and confirm each one before continuing.</p>{labMarkers.map((marker,index) => <div key={index} style={{borderTop:'1px solid var(--border-default)',padding:'10px 0'}}><strong>{marker.marker_name}</strong> <small>({marker.raw_label})</small>{marker.previous_value != null && <div>Previous result: {marker.previous_value} {marker.unit || ''}</div>}{marker.source_excerpt && <details open={marker.value == null && !!marker.reviewCrop}><summary>Original result and OCR row</summary>{marker.reviewCrop && <img src={marker.reviewCrop} alt={`Original result for ${marker.marker_name}`} style={{display:"block",maxWidth:"100%",maxHeight:120,objectFit:"contain",background:"white"}} />}<span>{marker.source_excerpt}</span></details>}{marker.review_reasons?.map(reason => <div key={reason} style={{color:'var(--danger)'}}>{reason}</div>)}<div style={{display:'flex',gap:8,flexWrap:'wrap'}}>{[['value','Value'],['unit','Unit'],['reference_range','Reference range']].map(([field,label]) => <label key={field}>{label}<input className="input" type="text" value={marker[field] ?? ''} onChange={event => { setReportStatus(''); setLabMarkers(items => items.map((item,i) => i === index ? {...item,[field]:event.target.value,confirmed:false,valueEdited:field === "value" ? true : item.valueEdited} : item)); }} /></label>)}</div><label><input type="checkbox" checked={marker.confirmed} onChange={event => { setReportStatus(''); setLabMarkers(items => items.map((item,i) => i === index ? {...item,confirmed:event.target.checked} : item)); }} /> I checked this result against the report</label> <button type="button" onClick={() => setLabMarkers(items => items.filter((_,i)=>i!==index))}>Remove</button></div>)}<div style={{fontSize:'0.75rem'}}>Only confirmed results and your question are sent to Groq. The answer is saved with this chat. This is informational support, not a diagnosis.</div>{reportStatus && <div role="alert" style={{margin:"10px 0",padding:"10px",borderRadius:8,background:"var(--danger-bg)",color:"var(--danger)",fontSize:"0.85rem"}}>{reportStatus}</div>}<button type="button" className="btn-primary" onClick={confirmReport} disabled={isTyping || !labMarkers.length}>{isTyping ? "Preparing answer…" : "Continue"}</button> <button type="button" className="btn-secondary" onClick={() => {setReportDraft(''); setLabMarkers([]); setReportStatus('');}} disabled={isTyping}>Cancel</button></div>}
          </div>}
          <div
            style={{
              maxWidth: '860px',
              margin: '0 auto',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-default)',
              borderRadius: 'var(--radius-lg)',
              padding: '4px 8px 4px 12px',
              transition: 'border-color var(--transition-fast)',
            }}
          >
            <input ref={fileInputRef} type="file" hidden multiple accept=".jpg,.jpeg,.png,.pdf,.docx,image/jpeg,image/png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={event => {setAttachedFiles(Array.from(event.target.files || [])); setReportStatus(''); event.target.value='';}} />
            <button type="button" className="btn-icon" aria-label="Upload test report" title="Upload test report" disabled={isTyping || !!reportDraft} onClick={() => fileInputRef.current?.click()}><IconPlus size={18} /></button>

            {/* Language Selector Pill */}
            <button
              onClick={() => setVoiceLang(voiceLang === 'en-US' ? 'ur-PK' : 'en-US')}
              className="badge"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                border: '1px solid var(--border-default)',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                fontSize: '0.6875rem',
                fontWeight: 700,
                padding: '4px 8px',
              }}
              title="Toggle speech language (English / Urdu)"
            >
              {voiceLang === 'en-US' ? 'EN' : 'UR'}
            </button>

            {/* Speech-to-Text Mic Button */}
            <button
              onClick={toggleListening}
              className="btn-icon"
              style={{
                backgroundColor: isListening ? 'var(--danger)' : 'transparent',
                color: isListening ? '#ffffff' : 'var(--text-secondary)',
                borderRadius: 'var(--radius-full)',
                width: 32,
                height: 32,
              }}
              title={isListening ? 'Stop listening' : 'Record voice query'}
            >
              {isListening ? <IconMicOff size={16} /> : <IconMic size={16} />}
            </button>

            {/* Text Input */}
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && sendMsg()}
              placeholder={isListening ? 'Listening... Speak your symptoms clearly' : 'Describe your symptoms, questions, or medical concern...'}
              disabled={isTyping}
              style={{
                flex: 1,
                border: 'none',
                backgroundColor: 'transparent',
                padding: '10px 4px',
                fontSize: '0.9375rem',
                boxShadow: 'none',
              }}
            />

            {/* Send Button */}
            <button
              onClick={() => sendMsg()}
              disabled={isTyping || !!reportDraft || (!inputText.trim() && !attachedFiles.length)}
              className="btn-primary"
              style={{
                padding: '8px 16px',
                fontSize: '0.8125rem',
                borderRadius: 'var(--radius-md)',
              }}
            >
              <span>Send</span>
              <IconSend size={14} />
            </button>
          </div>

          <div
            style={{
              textAlign: 'center',
              fontSize: '0.6875rem',
              color: 'var(--text-tertiary)',
              marginTop: '6px',
            }}
          >
            Clinical Assistant provides preliminary guidance. Always consult a licensed healthcare professional for diagnoses.
          </div>
        </div>

      </div>

      {/* Critical Medical Emergency Alert Modal */}
      {showEmergencyModal && (
        <div className="modal-overlay">
          <div
            className="modal-card"
            style={{
              maxWidth: '540px',
              borderTop: '4px solid var(--danger)',
              padding: '24px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
              <div
                style={{
                  width: 42,
                  height: 42,
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'var(--danger-bg)',
                  color: 'var(--danger)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconAlert size={22} />
              </div>
              <div>
                <h3 style={{ fontSize: '1.125rem', fontWeight: 800, color: 'var(--danger)', margin: 0 }}>
                  Critical Medical Emergency
                </h3>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>
                  Immediate clinical intervention required
                </span>
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--bg-tertiary)',
                padding: '14px 16px',
                borderRadius: 'var(--radius-md)',
                fontSize: '0.875rem',
                lineHeight: '1.6',
                color: 'var(--text-primary)',
                marginBottom: '20px',
                border: '1px solid var(--border-default)',
                whiteSpace: 'pre-wrap',
              }}
            >
              {emergencyMsgText}
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                onClick={() => setShowEmergencyModal(false)}
                className="btn-secondary"
                style={{ flex: 1 }}
              >
                Acknowledge Warning
              </button>

              <a
                href="tel:1122"
                className="btn-danger"
                style={{
                  flex: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textDecoration: 'none',
                  gap: '8px',
                }}
              >
                <IconPhone size={16} />
                <span>Call Emergency (1122)</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {showReport && <ConsultationReport name={userProfile?.name || currentUser?.displayName || 'Not provided'} age={userProfile?.age ?? ''} allergies={userProfile?.allergies || 'Not provided'} messages={messages.filter(m => (m.sender === 'user' || m.sender === 'ai') && typeof m.text === 'string')} onClose={() => setShowReport(false)} />}

      {/* Delete Consultation Confirmation Modal */}
      {showDeleteModal && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ maxWidth: '400px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'var(--danger-bg)',
                  color: 'var(--danger)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconTrash size={20} />
              </div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 700, margin: 0 }}>
                Delete Consultation?
              </h3>
            </div>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-secondary)', marginBottom: '20px', lineHeight: '1.5' }}>
              This consultation record will be permanently deleted from your secure cloud history.
            </p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setShowDeleteModal(false)}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                className="btn-danger"
              >
                Delete Record
              </button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
