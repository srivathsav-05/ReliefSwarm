import type { MutableRefObject } from 'react';

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start: () => void;
  stop: () => void;
}

export function readBlobAsBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      resolve(res.includes(',') ? res.split(',')[1] : '');
    };
    reader.onerror = () => reject(new Error('Could not read audio'));
    reader.readAsDataURL(blob);
  });
}

function startBrowserSpeechCapture(): { getTranscript: () => string; stop: () => void } {
  let spoken = '';
  const win = window as unknown as {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };
  const Ctor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  if (!Ctor) return { getTranscript: () => '', stop: () => undefined };
  try {
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = 'en-IN';
    rec.onresult = (ev) => {
      const parts: string[] = [];
      for (let i = 0; i < ev.results.length; i += 1) {
        const text = ev.results[i]?.[0]?.transcript?.trim();
        if (text) parts.push(text);
      }
      if (parts.length > 0) spoken = parts.join(' ');
    };
    rec.start();
    return {
      getTranscript: () => spoken.trim(),
      stop: () => {
        try {
          rec.stop();
        } catch {
          // ignore stop errors
        }
      },
    };
  } catch {
    return { getTranscript: () => '', stop: () => undefined };
  }
}

export async function startMicrophoneRecording(params: {
  mediaRecorderRef: MutableRefObject<MediaRecorder | null>;
  audioChunksRef: MutableRefObject<Blob[]>;
  recordingStartedAtRef: MutableRefObject<number>;
  onShort: () => void;
  onAudioReady: (b64: string, mime: string, fallbackTranscript?: string) => void;
  onReadError: () => void;
}): Promise<boolean> {
  const {
    mediaRecorderRef,
    audioChunksRef,
    recordingStartedAtRef,
    onShort,
    onAudioReady,
    onReadError,
  } = params;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream);
  const speech = startBrowserSpeechCapture();
  audioChunksRef.current = [];
  recordingStartedAtRef.current = Date.now();
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
  };
  recorder.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    speech.stop();
    const elapsedMs = Date.now() - recordingStartedAtRef.current;
    const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
    if (elapsedMs < 1000 || blob.size === 0) {
      onShort();
      return;
    }
    void readBlobAsBase64(blob)
      .then((b64) => {
        if (!b64) onShort();
        else onAudioReady(b64, recorder.mimeType || 'audio/webm', speech.getTranscript());
      })
      .catch(onReadError);
  };
  mediaRecorderRef.current = recorder;
  recorder.start();
  return true;
}
