import { Check, Mic, MicOff, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/src/auth/AuthContext';
import { Button } from '@/src/components/ui/Button';
import { appConfig } from '@/src/config/env';

interface VoiceReportingCardProps {
  jobId: string;
  onVisitRecorded?: () => void;
}

interface VisitPreview {
  visitDateTimeIso: string;
  workPerformed: string;
  observations: string;
  diagnosis: string;
  outcome: string;
  incompleteReason?: string | null;
  requiredPartName?: string | null;
  requiredQuantity?: number | null;
  additionalNotes?: string | null;
}

interface PendingReport {
  confirmationId: string;
  report: VisitPreview;
  technician: string;
}

interface PendingActionConfirmation {
  confirmationId: string;
  action: string;
  jobId: string;
  summary: string;
  message: string;
}

interface TranscriptLine {
  speaker: 'input' | 'output';
  text: string;
}

type VoiceStatus = 'idle' | 'connecting' | 'recording' | 'error';

function resampleToPcm16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const ratio = sampleRate / 16_000;
  const outputLength = Math.floor(samples.length / ratio);
  const buffer = new ArrayBuffer(outputLength * 2);
  const view = new DataView(buffer);

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio);
    const end = Math.min(Math.floor((outputIndex + 1) * ratio), samples.length);
    let total = 0;
    for (let inputIndex = start; inputIndex < end; inputIndex += 1) {
      total += samples[inputIndex];
    }
    const average = end > start ? total / (end - start) : 0;
    const clipped = Math.max(-1, Math.min(1, average));
    view.setInt16(outputIndex * 2, clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff, true);
  }

  return buffer;
}

export function VoiceReportingCard({ jobId, onVisitRecorded }: VoiceReportingCardProps) {
  const { user } = useAuth();
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [statusMessage, setStatusMessage] = useState('Ready to connect');
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [pendingReport, setPendingReport] = useState<PendingReport | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingActionConfirmation | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playbackRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const pendingRef = useRef(false);

  function releaseAudio() {
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    playbackRef.current.forEach((source) => source.stop());
    playbackRef.current.clear();
    processorRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close();
  }

  function stopSession() {
    releaseAudio();
    pendingRef.current = false;
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    setStatus('idle');
    setStatusMessage('Session stopped');
    setPendingReport(null);
    setIsConfirming(false);
  }

  useEffect(() => () => {
    releaseAudio();
    socketRef.current?.close();
  }, []);

  function playPcm(base64Data: string) {
    const context = contextRef.current;
    if (!context) return;
    const binary = atob(base64Data);
    const pcm = new DataView(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      pcm.setUint8(index, binary.charCodeAt(index));
    }
    const frameCount = Math.floor(binary.length / 2);
    const audio = context.createBuffer(1, frameCount, 24_000);
    const channel = audio.getChannelData(0);
    for (let index = 0; index < frameCount; index += 1) {
      channel[index] = pcm.getInt16(index * 2, true) / 0x8000;
    }
    const source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    playbackRef.current.add(source);
    source.onended = () => playbackRef.current.delete(source);
    source.start();
  }

  function handleServerMessage(raw: string) {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (message.type === 'audio_reset') {
      playbackRef.current.forEach((source) => source.stop());
      playbackRef.current.clear();
      setTranscript((current) => current.filter((line) => line.speaker === 'input'));
    } else if (message.type === 'status') {
      if (message.status === 'connected') {
        setStatus('recording');
        setStatusMessage('Connected · listening in Hindi and English');
      } else if (message.status === 'connecting') {
        setStatusMessage('Opening Gemini Live session…');
      } else if (message.status === 'error') {
        setStatus('error');
        setStatusMessage('Connection failed');
        setErrorMessage(String(message.message ?? 'Voice session failed.'));
        releaseAudio();
      }
    } else if (message.type === 'transcription') {
      const speaker = message.speaker === 'output' ? 'output' : 'input';
      const text = String(message.text ?? '').trim();
      if (text) setTranscript((current) => [...current.slice(-7), { speaker, text }]);
    } else if (message.type === 'audio' && typeof message.data === 'string') {
      playPcm(message.data);
    } else if (message.type === 'report_preview') {
      pendingRef.current = true;
      setPendingReport({
        confirmationId: String(message.confirmationId),
        report: message.report as VisitPreview,
        technician: String(message.technician ?? 'Technician'),
      });
      setIsConfirming(false);
    } else if (message.type === 'action_confirmation') {
      pendingRef.current = true;
      setPendingAction({
        confirmationId: String(message.confirmationId),
        action: String(message.action),
        jobId: String(message.jobId),
        summary: String(message.summary),
        message: String(message.message),
      });
      setIsConfirming(false);
    } else if (message.type === 'visit_recorded') {
      pendingRef.current = false;
      const visitReport = message.visitReport as { id?: string } | undefined;
      setSavedMessage(`Visit ${visitReport?.id ?? ''} saved successfully.`.trim());
      setPendingReport(null);
      setIsConfirming(false);
      onVisitRecorded?.();
    } else if (message.type === 'job_status_updated') {
      pendingRef.current = false;
      const job = message.job as { status?: string } | undefined;
      setSavedMessage(`Job status updated to ${job?.status ?? 'completed'}.`);
      setPendingAction(null);
      setIsConfirming(false);
      onVisitRecorded?.();
    } else if (message.type === 'report_cancelled' || message.type === 'confirmation_cancelled') {
      pendingRef.current = false;
      setPendingReport(null);
      setPendingAction(null);
      setIsConfirming(false);
    } else if (message.type === 'error') {
      setErrorMessage(String(message.message ?? 'Voice request failed.'));
      setIsConfirming(false);
    }
  }

  async function startSession() {
    setErrorMessage(null);
    setSavedMessage(null);
    setTranscript([]);
    setStatus('connecting');
    setStatusMessage('Requesting microphone access…');

    try {
      if (appConfig.dataSourceMode !== 'backend') {
        throw new Error('Voice reporting is available only in backend mode.');
      }
      if (user?.role !== 'technician') {
        throw new Error('Select the demo technician workspace to start voice reporting.');
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone capture requires HTTPS or localhost.');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      const context = new AudioContext();
      contextRef.current = context;
      await context.resume();

      const socketUrl = `${appConfig.wsBaseUrl}/ws/voice/${encodeURIComponent(jobId)}?demoRole=technician`;
      const socket = new WebSocket(socketUrl);
      socket.binaryType = 'arraybuffer';
      socketRef.current = socket;
      socket.onmessage = (event: MessageEvent<string>) => handleServerMessage(event.data);
      socket.onerror = () => {
        setErrorMessage('Could not connect to the voice service.');
        setStatus('error');
        setStatusMessage('Connection failed');
      };
      socket.onclose = () => {
        if (socketRef.current === socket) {
          socketRef.current = null;
          releaseAudio();
          setStatus((current) => current === 'error' ? 'error' : 'idle');
          setStatusMessage((current) => current === 'Connection failed' ? current : 'Disconnected');
        }
      };
      socket.onopen = () => {
        const source = context.createMediaStreamSource(stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          if (socket.readyState !== WebSocket.OPEN || pendingRef.current) return;
          socket.send(resampleToPcm16(event.inputBuffer.getChannelData(0), context.sampleRate));
        };
        source.connect(processor);
        processor.connect(context.destination);
        sourceRef.current = source;
        processorRef.current = processor;
      };
    } catch (error) {
      releaseAudio();
      socketRef.current?.close();
      socketRef.current = null;
      setStatus('error');
      setStatusMessage('Unable to start');
      setErrorMessage(error instanceof Error ? error.message : 'Unable to start voice reporting.');
    }
  }

  function confirmReport(approved: boolean) {
    if (!pendingReport || socketRef.current?.readyState !== WebSocket.OPEN) return;
    setIsConfirming(true);
    socketRef.current.send(JSON.stringify({
      type: 'confirm_visit',
      confirmationId: pendingReport.confirmationId,
      approved,
    }));
  }

  function confirmAction(approved: boolean) {
    if (!pendingAction || socketRef.current?.readyState !== WebSocket.OPEN) return;
    setIsConfirming(true);
    socketRef.current.send(JSON.stringify({
      type: 'confirm_action',
      confirmationId: pendingAction.confirmationId,
      approved,
    }));
  }

  const isBackendMode = appConfig.dataSourceMode === 'backend';
  const isTechnician = user?.role === 'technician';
  const isRunning = status === 'connecting' || status === 'recording';

  return (
    <section aria-label="Voice visit reporting" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600">
            <Mic className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Voice visit report</h2>
            <p className="mt-0.5 text-xs text-slate-600">Hindi · English · Demo only</p>
          </div>
        </div>
        <span className={`mt-1 inline-flex items-center gap-1.5 text-xs font-medium ${status === 'recording' ? 'text-emerald-700' : status === 'error' ? 'text-red-700' : 'text-slate-500'}`}>
          <span className={`h-2 w-2 rounded-full ${status === 'recording' ? 'bg-emerald-600' : status === 'error' ? 'bg-red-600' : 'bg-slate-400'}`} aria-hidden="true" />
          {statusMessage}
        </span>
      </div>

      {!isBackendMode && <p className="text-xs leading-relaxed text-amber-800">Voice reporting needs backend mode. Mock mode remains unchanged.</p>}
      {errorMessage && <p role="alert" className="text-xs leading-relaxed text-red-700">{errorMessage}</p>}
      {savedMessage && <p role="status" className="text-xs leading-relaxed text-emerald-700">{savedMessage}</p>}

      {!isRunning ? (
        <Button
          variant="primary"
          className="w-full"
          onClick={() => void startSession()}
          disabled={!isBackendMode || !isTechnician}
        >
          <Mic className="h-4 w-4" aria-hidden="true" />
          <span>Start voice report</span>
        </Button>
      ) : (
        <Button variant="secondary" className="w-full" onClick={stopSession}>
          <MicOff className="h-4 w-4" aria-hidden="true" />
          <span>End session</span>
        </Button>
      )}

      {pendingReport && (
        <div className="space-y-3 border-t border-slate-200 pt-4" aria-label="Review extracted visit report">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Review before saving</h3>
            <p className="mt-0.5 text-xs text-slate-600">Prepared for {pendingReport.technician} · {jobId}</p>
          </div>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            <div><dt className="font-medium text-slate-500">Outcome</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.outcome}</dd></div>
            <div><dt className="font-medium text-slate-500">Visit time</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.visitDateTimeIso}</dd></div>
            <div><dt className="font-medium text-slate-500">Work performed</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.workPerformed}</dd></div>
            <div><dt className="font-medium text-slate-500">Observations</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.observations}</dd></div>
            <div><dt className="font-medium text-slate-500">Diagnosis</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.diagnosis}</dd></div>
            {pendingReport.report.incompleteReason && <div><dt className="font-medium text-slate-500">Incomplete reason</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.incompleteReason}</dd></div>}
            {pendingReport.report.requiredPartName && <div><dt className="font-medium text-slate-500">Required part</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.requiredPartName} · Qty {pendingReport.report.requiredQuantity}</dd></div>}
            {pendingReport.report.additionalNotes && <div><dt className="font-medium text-slate-500">Notes</dt><dd className="mt-0.5 text-slate-900">{pendingReport.report.additionalNotes}</dd></div>}
          </dl>
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1" onClick={() => confirmReport(true)} disabled={isConfirming}>
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{isConfirming ? 'Saving…' : 'Confirm and save'}</span>
            </Button>
            <Button variant="secondary" onClick={() => confirmReport(false)} disabled={isConfirming} aria-label="Cancel report">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      {pendingAction && (
        <div className="space-y-3 border-t border-slate-200 pt-4" aria-label="Confirm job completion">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Confirm job completion</h3>
            <p className="mt-0.5 text-xs text-slate-600">{pendingAction.jobId} · {pendingAction.summary}</p>
            <p className="mt-1 text-xs text-slate-700">{pendingAction.message}</p>
          </div>
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1" onClick={() => confirmAction(true)} disabled={isConfirming}>
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{isConfirming ? 'Updating…' : 'Confirm completion'}</span>
            </Button>
            <Button variant="secondary" onClick={() => confirmAction(false)} disabled={isConfirming} aria-label="Cancel status update">
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}

      {transcript.length > 0 && (
        <div className="space-y-2 border-t border-slate-200 pt-3" aria-live="polite" aria-label="Live transcription">
          {transcript.map((line, index) => (
            <p key={`${index}-${line.speaker}`} className="text-xs leading-relaxed text-slate-700">
              <span className="font-semibold text-slate-500">{line.speaker === 'input' ? 'You' : 'FixFlow'}: </span>
              {line.text}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
