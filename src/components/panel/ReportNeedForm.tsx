import { Camera, Mic, Send, Square } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';

interface ReportNeedFormProps {
  onlineMode: boolean;
  lastIntakeNotice: string | null;
  liveStatusText?: string | null;
  onSubmitNeed: (text: string) => Promise<boolean | void>;
  onSubmitVoiceAudio?: (
    base64Data: string,
    mimeType: string
  ) => Promise<{ ok: boolean; transcript?: string } | void>;
  onSubmitFloodPhoto?: (base64Data: string, mimeType: string, fileName: string) => Promise<void>;
}

export function ReportNeedForm({
  onlineMode,
  lastIntakeNotice,
  liveStatusText,
  onSubmitNeed,
  onSubmitVoiceAudio,
  onSubmitFloodPhoto,
}: ReportNeedFormProps) {
  const [needText, setNeedText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const handleToggleRecordVoice = async () => {
    if (!onSubmitVoiceAudio || transcribing) return;
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    setLocalNotice(null);
    if (!onlineMode) {
      setLocalNotice('Voice needs Online mode');
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setLocalNotice('Microphone unavailable in this browser');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recordingStartedAtRef.current = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const elapsedMs = Date.now() - recordingStartedAtRef.current;
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (elapsedMs < 1000 || blob.size === 0) {
          setLocalNotice('Recording too short');
          return;
        }
        setTranscribing(true);
        const reader = new FileReader();
        reader.onloadend = () => {
          const res = typeof reader.result === 'string' ? reader.result : '';
          const b64 = res.includes(',') ? res.split(',')[1] : '';
          if (!b64) {
            setTranscribing(false);
            setLocalNotice('Recording too short');
            return;
          }
          void Promise.resolve(onSubmitVoiceAudio(b64, recorder.mimeType || 'audio/webm'))
            .then((outcome) => {
              if (outcome && !outcome.ok && outcome.transcript) {
                setNeedText(outcome.transcript);
              }
            })
            .finally(() => setTranscribing(false));
        };
        reader.onerror = () => {
          setTranscribing(false);
          setLocalNotice('Could not read recorded audio');
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setLocalNotice('Microphone permission denied');
    }
  };

  const handlePhotoChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onSubmitFloodPhoto) return;
    setPhotoBusy(true);
    try {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const b64 = res.includes(',') ? res.split(',')[1] : '';
        void onSubmitFloodPhoto(b64, file.type || 'image/jpeg', file.name).finally(() =>
          setPhotoBusy(false)
        );
      };
      reader.readAsDataURL(file);
    } catch {
      setPhotoBusy(false);
    }
  };

  const handleNeedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = needText.trim();
    if (!trimmed || submitting) return;
    setLocalNotice(null);
    setSubmitting(true);
    try {
      const ok = await onSubmitNeed(trimmed);
      if (ok !== false) {
        setNeedText('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
      <div className="flex items-center justify-between">
        <label
          htmlFor="report-need-input"
          className="font-label text-section-label uppercase text-on-surface-muted"
        >
          Report a need
        </label>
        <span className="font-mono text-[10px] text-on-surface-muted">
          {onlineMode ? 'Gemini Flash' : 'Cached / Parser'}
        </span>
      </div>
      <form onSubmit={handleNeedSubmit} className="flex gap-1.5">
        <input
          id="report-need-input"
          type="text"
          value={needText}
          onChange={(e) => setNeedText(e.target.value)}
          maxLength={500}
          autoComplete="off"
          aria-describedby="report-need-help"
          placeholder="Singh Nagar shelter, 300 people, urgent water"
          className="flex-1 min-w-0 h-8 px-2 rounded-sm bg-surface-panel border border-outline-strong text-body-sm text-on-surface placeholder:text-on-surface-muted focus:border-primary"
        />
        <button
          type="submit"
          disabled={!needText.trim() || submitting}
          aria-label={submitting ? 'Adding need' : 'Add need as a relief order'}
          className="h-8 px-2.5 rounded-sm bg-primary text-on-primary font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45"
        >
          <Send className="w-3 h-3" />
          <span>{submitting ? '...' : 'Add'}</span>
        </button>
        {onSubmitVoiceAudio && (
          <button
            type="button"
            disabled={transcribing}
            onClick={() => void handleToggleRecordVoice()}
            aria-pressed={recording}
            aria-label={
              transcribing
                ? 'Transcribing voice request'
                : recording
                  ? 'Stop voice recording'
                  : 'Record Voice (Telugu, Hindi, English)'
            }
            title="Record Voice (Telugu / Hindi / English)"
            className={`h-8 px-2 rounded-sm border font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45 ${
              recording
                ? 'bg-danger-container border-danger text-on-danger-container'
                : 'bg-surface-panel border-outline-strong text-on-surface-muted hover:text-on-surface'
            }`}
          >
            {recording ? <Square className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
            <span>{transcribing ? 'Transcribing...' : recording ? 'Stop' : 'Record Voice'}</span>
          </button>
        )}
        {onSubmitFloodPhoto && (
          <>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              aria-label="Upload flooded road photo"
              onChange={(e) => void handlePhotoChange(e)}
            />
            <button
              type="button"
              disabled={photoBusy}
              onClick={() => photoInputRef.current?.click()}
              title="Photo-to-Reroute (Gemini Vision)"
              className="h-8 px-2 rounded-sm bg-surface-panel border border-outline-strong text-on-surface-muted hover:text-on-surface font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45"
            >
              <Camera className="w-3 h-3" />
              <span>{photoBusy ? '...' : 'Photo'}</span>
            </button>
          </>
        )}
      </form>
      {liveStatusText && <div className="font-mono text-[10px] text-warning">{liveStatusText}</div>}
      <p id="report-need-help" className="sr-only">
        Describe the site, number of people, item and urgency. The engine computes the quantity.
      </p>
      <div role="status" className="font-mono text-[11px] text-primary">
        {localNotice ?? lastIntakeNotice ?? ''}
      </div>
    </section>
  );
}
