import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Mic, Square } from 'lucide-react';
import { endpoints } from '../api/endpoints.js';

const MAX_RECORD_MS = 30_000;
const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
const canRecord = () =>
  typeof window !== 'undefined' && 'MediaRecorder' in window && navigator.mediaDevices?.getUserMedia;

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });

/**
 * Voice → text (Objective 2). 1) Browser Web Speech API with the language's speech_locale.
 * 2) Fallback: record ≤30 s, send to /chat/transcribe; the server keeps only the text.
 * Raw audio is never stored anywhere (guardrail 5).
 */
export function VoiceInputButton({ onText, onError, disabled }) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState('idle'); // idle | listening | sending
  const recRef = useRef(null);
  const languages = useQuery({
    queryKey: ['languages'],
    queryFn: endpoints.languages,
    staleTime: 30 * 60_000,
  });
  const locale =
    languages.data?.languages?.find((l) => l.code === i18n.language)?.speech_locale ?? i18n.language;

  useEffect(() => () => recRef.current?.stop?.(), []);

  if (!SpeechRecognitionImpl && !canRecord()) return null;

  const startSpeechApi = () => {
    const rec = new SpeechRecognitionImpl();
    rec.lang = locale;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => onText(e.results[0][0].transcript);
    rec.onerror = () => onError?.(t('chat.voiceError'));
    rec.onend = () => setState('idle');
    recRef.current = rec;
    rec.start();
    setState('listening');
  };

  const startRecorder = async () => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      onError?.(t('chat.voiceError'));
      return;
    }
    const mimeType =
      ['audio/webm', 'audio/ogg', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((tr) => tr.stop());
      setState('sending');
      try {
        const blob = new Blob(chunks, { type: (rec.mimeType || 'audio/webm').split(';')[0] });
        const { text } = await endpoints.transcribe(await blobToBase64(blob), blob.type);
        onText(text);
      } catch {
        onError?.(t('chat.voiceError'));
      } finally {
        setState('idle');
      }
    };
    recRef.current = rec;
    rec.start();
    setState('listening');
    setTimeout(() => rec.state === 'recording' && rec.stop(), MAX_RECORD_MS);
  };

  const toggle = () => {
    if (state === 'listening') {
      recRef.current?.stop();
      return;
    }
    if (SpeechRecognitionImpl) startSpeechApi();
    else startRecorder();
  };

  const listening = state === 'listening';
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled || state === 'sending'}
      className={`inline-flex size-11 shrink-0 items-center justify-center rounded-xl ${
        listening ? 'animate-pulse bg-rose-600 text-white' : 'bg-subtle text-ink hover:bg-line'
      } disabled:opacity-50`}
      aria-label={listening ? t('chat.stopVoice') : t('chat.startVoice')}
      aria-pressed={listening}
    >
      {listening ? <Square className="size-5" /> : <Mic className="size-5" />}
    </button>
  );
}
