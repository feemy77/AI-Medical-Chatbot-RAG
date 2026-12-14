import { Capacitor } from '@capacitor/core';
import { SpeechRecognition } from '@capacitor-community/speech-recognition';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

// Track current active web speech instances
let activeWebRecognition = null;
let isCurrentlySpeaking = false;

/**
 * Strips markdown, emojis, asterisks, lines, and clinical dividers from text
 * so Text-to-Speech sounds natural and intelligible.
 */
export function cleanTextForSpeech(text) {
  if (!text) return '';
  return text
    .replace(/[#*_~`]/g, '')                       // Markdown formatting
    .replace(/─+/g, '')                             // Unicode lines
    .replace(/[🩺📋💊🛡️⚠️🚨✨➕💬👤🏠📊●⏳]/gu, '') // Common emojis
    .replace(/•\s*/g, '. ')                         // Bullet points
    .replace(/\n+/g, '. ')                          // Newlines to pauses
    .replace(/\s{2,}/g, ' ')                        // Extra spaces
    .trim();
}

/**
 * Speaks text using Text-to-Speech (Native Capacitor plugin or Browser SpeechSynthesis fallback)
 */
export async function speakResponse(text, lang = 'english', onEndCallback = null) {
  try {
    // Stop any currently playing audio first
    await stopSpeaking();

    const clean = cleanTextForSpeech(text);
    if (!clean) return;

    const targetLang = lang === 'roman_urdu' ? 'ur-PK' : 'en-US';

    if (Capacitor.isNativePlatform()) {
      isCurrentlySpeaking = true;
      await TextToSpeech.speak({
        text: clean,
        lang: targetLang,
        rate: 1.0,
        pitch: 1.0,
        volume: 1.0,
        category: 'ambient',
      });
      isCurrentlySpeaking = false;
      if (onEndCallback) onEndCallback();
    } else {
      // Browser Web Speech Synthesis Fallback
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel(); // Stop prior audio
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = targetLang;
        utterance.rate = 0.95;
        utterance.pitch = 1.0;

        // Try to match available voices
        const voices = window.speechSynthesis.getVoices();
        if (voices && voices.length > 0) {
          const matchedVoice = voices.find(v => v.lang.startsWith(targetLang.split('-')[0])) || voices[0];
          if (matchedVoice) utterance.voice = matchedVoice;
        }

        utterance.onend = () => {
          isCurrentlySpeaking = false;
          if (onEndCallback) onEndCallback();
        };

        utterance.onerror = (e) => {
          console.warn('SpeechSynthesis error:', e);
          isCurrentlySpeaking = false;
          if (onEndCallback) onEndCallback();
        };

        isCurrentlySpeaking = true;
        window.speechSynthesis.speak(utterance);
      } else {
        console.warn('Text-to-Speech is not supported in this environment.');
      }
    }
  } catch (err) {
    console.error('Text-to-Speech execution error:', err);
    isCurrentlySpeaking = false;
    if (onEndCallback) onEndCallback();
  }
}

/**
 * Stops any ongoing Text-to-Speech playback immediately.
 */
export async function stopSpeaking() {
  try {
    if (Capacitor.isNativePlatform()) {
      await TextToSpeech.stop().catch(() => {});
    } else if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch (err) {
    console.warn('Error stopping speech:', err);
  } finally {
    isCurrentlySpeaking = false;
  }
}

/**
 * Starts speech recognition for speech-to-text.
 * Supports en-US and ur-PK.
 */
export async function startSpeechRecognition({
  lang = 'en-US',
  onResult,
  onError,
  onEnd
}) {
  try {
    if (Capacitor.isNativePlatform()) {
      // Native Capacitor Speech Recognition
      const availability = await SpeechRecognition.available();
      if (!availability.available) {
        if (onError) onError('Speech recognition is not available on this device.');
        if (onEnd) onEnd();
        return;
      }
      const permission = await SpeechRecognition.checkPermissions();
      if (permission.speechRecognition !== 'granted') {
        const req = await SpeechRecognition.requestPermissions();
        if (req.speechRecognition !== 'granted') {
          if (onError) onError('Microphone and Speech Recognition permission denied.');
          if (onEnd) onEnd();
          return;
        }
      }

      const result = await SpeechRecognition.start({
        language: lang,
        maxResults: 1,
        prompt: lang === 'ur-PK' ? 'Apni alamat bolein...' : 'Describe your symptoms...',
        partialResults: false,
        popup: false,
      });
      if (result?.matches?.length && onResult) onResult(result.matches[0]);
      if (onEnd) onEnd();

    } else {
      // Web Browser Speech Recognition fallback
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        if (onError) onError('Speech recognition is not supported in this web browser. Please use Chrome/Edge or the Android app.');
        return;
      }

      if (activeWebRecognition) {
        try { activeWebRecognition.abort(); } catch { }
      }

      const recognition = new SpeechRec();
      activeWebRecognition = recognition;
      recognition.lang = lang;
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          transcript += event.results[i][0].transcript;
        }
        if (onResult && transcript) onResult(transcript);
      };

      recognition.onerror = (event) => {
        console.warn('Speech recognition error event:', event.error);
        if (event.error === 'not-allowed') {
          if (onError) onError('Microphone access was denied. Please allow microphone permissions.');
        } else if (event.error !== 'no-speech') {
          if (onError) onError(`Speech error: ${event.error}`);
        }
      };

      recognition.onend = () => {
        activeWebRecognition = null;
        if (onEnd) onEnd();
      };

      recognition.start();
    }
  } catch (err) {
    console.error('Speech recognition start failed:', err);
    if (onError) onError(err.message || 'Failed to start speech recognition.');
    if (onEnd) onEnd();
  }
}

/**
 * Stops ongoing speech recognition.
 */
export async function stopSpeechRecognition() {
  try {
    if (Capacitor.isNativePlatform()) {
      SpeechRecognition.stop().catch(() => {});
    } else if (activeWebRecognition) {
      activeWebRecognition.stop();
      activeWebRecognition = null;
    }
  } catch (err) {
    console.warn('Error stopping speech recognition:', err);
  }
}
