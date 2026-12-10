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

function readBlobAsBase64(blob: Blob): Promise<string> {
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

function VoiceRecordButton({
  recording,
  transcribing,
  onClick,
}: {
  recording: boolean;
  transcribing: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={transcribing}
      onClick={onClick}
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
  );
}

async function startMicrophoneRecording(params: {
  mediaRecorderRef: React.MutableRefObject<MediaRecorder | null>;
  audioChunksRef: React.MutableRefObject<Blob[]>;
  recordingStartedAtRef: React.MutableRefObject<number>;
  onShort: () => void;
  onAudioReady: (b64: string, mime: string) => void;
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
      onShort();
      return;
    }
    void readBlobAsBase64(blob)
      .then((b64) => {
        if (!b64) onShort();
        else onAudioReady(b64, recorder.mimeType || 'audio/webm');
      })
      .catch(onReadError);
  };
  mediaRecorderRef.current = recorder;
  recorder.start();
  return true;
}

function useVoiceAndPhotoHandlers(params: {
  onlineMode: boolean;
  onSubmitVoiceAudio?: (
    audioBase64: string,
    mimeType: string
  ) => Promise<{ ok: boolean; transcript?: string } | void>;
  onSubmitFloodPhoto?: (imageBase64: string, mimeType: string, fileName: string) => Promise<void>;
  setNeedText: (v: string) => void;
  setLocalNotice: (v: string | null) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStartedAtRef = useRef<number>(0);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const handleToggleRecordVoice = async () => {
    if (!params.onSubmitVoiceAudio || transcribing) return;
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    params.setLocalNotice(null);
    if (!params.onlineMode) return params.setLocalNotice('Voice needs Online mode');
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      return params.setLocalNotice('Microphone unavailable in this browser');
    }
    try {
      await startMicrophoneRecording({
        mediaRecorderRef,
        audioChunksRef,
        recordingStartedAtRef,
        onShort: () => params.setLocalNotice('Recording too short'),
        onReadError: () => {
          setTranscribing(false);
          params.setLocalNotice('Could not read recorded audio');
        },
        onAudioReady: (b64, mime) => {
          setTranscribing(true);
          void Promise.resolve(params.onSubmitVoiceAudio?.(b64, mime))
            .then((outcome) => {
              if (outcome && !outcome.ok && outcome.transcript)
                params.setNeedText(outcome.transcript);
            })
            .finally(() => setTranscribing(false));
        },
      });
      setRecording(true);
    } catch {
      params.setLocalNotice('Microphone permission denied');
    }
  };

  const handlePhotoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !params.onSubmitFloodPhoto) return;
    setPhotoBusy(true);
    void readBlobAsBase64(file)
      .then((b64) => params.onSubmitFloodPhoto?.(b64, file.type || 'image/jpeg', file.name))
      .finally(() => setPhotoBusy(false));
  };

  return {
    recording,
    transcribing,
    photoBusy,
    photoInputRef,
    handleToggleRecordVoice,
    handlePhotoChange,
  };
}

function ReportNeedActions(props: {
  needText: string;
  submitting: boolean;
  recording: boolean;
  transcribing: boolean;
  photoBusy: boolean;
  hasVoice: boolean;
  hasPhoto: boolean;
  onToggleVoice: () => void;
  onPickPhoto: () => void;
}) {
  return (
    <>
      <button
        type="submit"
        disabled={!props.needText.trim() || props.submitting}
        aria-label={props.submitting ? 'Adding need' : 'Add need as a relief order'}
        className="h-8 px-2.5 rounded-sm bg-primary text-on-primary font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45"
      >
        <Send className="w-3 h-3" />
        <span>{props.submitting ? '...' : 'Add'}</span>
      </button>
      {props.hasVoice && (
        <VoiceRecordButton
          recording={props.recording}
          transcribing={props.transcribing}
          onClick={props.onToggleVoice}
        />
      )}
      {props.hasPhoto && (
        <button
          type="button"
          disabled={props.photoBusy}
          onClick={props.onPickPhoto}
          title="Photo-to-Reroute (Gemini Vision)"
          className="h-8 px-2 rounded-sm bg-surface-panel border border-outline-strong text-on-surface-muted hover:text-on-surface font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45"
        >
          <Camera className="w-3 h-3" />
          <span>{props.photoBusy ? '...' : 'Photo'}</span>
        </button>
      )}
    </>
  );
}

function ReportNeedHeader({ onlineMode }: { onlineMode: boolean }) {
  return (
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
  );
}

function ReportNeedFooter({
  liveStatusText,
  notice,
}: {
  liveStatusText?: string | null;
  notice: string;
}) {
  return (
    <>
      {liveStatusText && <div className="font-mono text-[10px] text-warning">{liveStatusText}</div>}
      <p id="report-need-help" className="sr-only">
        Describe the site, number of people, item and urgency. The engine computes the quantity.
      </p>
      <div role="status" className="font-mono text-[11px] text-primary">
        {notice}
      </div>
    </>
  );
}

function submitNeedText(
  needText: string,
  submitting: boolean,
  onSubmitNeed: (text: string) => Promise<boolean | void> | boolean,
  setLocalNotice: (v: string | null) => void,
  setSubmitting: (v: boolean) => void,
  setNeedText: (v: string) => void
) {
  const trimmed = needText.trim();
  if (!trimmed || submitting) return;
  setLocalNotice(null);
  setSubmitting(true);
  void Promise.resolve(onSubmitNeed(trimmed))
    .then((ok) => {
      if (ok !== false) setNeedText('');
    })
    .finally(() => setSubmitting(false));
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
  const [localNotice, setLocalNotice] = useState<string | null>(null);
  const {
    recording,
    transcribing,
    photoBusy,
    photoInputRef,
    handleToggleRecordVoice,
    handlePhotoChange,
  } = useVoiceAndPhotoHandlers({
    onlineMode,
    onSubmitVoiceAudio,
    onSubmitFloodPhoto,
    setNeedText,
    setLocalNotice,
  });

  const handleNeedSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitNeedText(needText, submitting, onSubmitNeed, setLocalNotice, setSubmitting, setNeedText);
  };

  return (
    <section className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
      <ReportNeedHeader onlineMode={onlineMode} />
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
        {onSubmitFloodPhoto && (
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Upload flooded road photo"
            onChange={handlePhotoChange}
          />
        )}
        <ReportNeedActions
          needText={needText}
          submitting={submitting}
          recording={recording}
          transcribing={transcribing}
          photoBusy={photoBusy}
          hasVoice={Boolean(onSubmitVoiceAudio)}
          hasPhoto={Boolean(onSubmitFloodPhoto)}
          onToggleVoice={() => void handleToggleRecordVoice()}
          onPickPhoto={() => photoInputRef.current?.click()}
        />
      </form>
      <ReportNeedFooter
        liveStatusText={liveStatusText}
        notice={localNotice ?? lastIntakeNotice ?? ''}
      />
    </section>
  );
}
