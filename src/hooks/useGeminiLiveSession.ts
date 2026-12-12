import { useCallback, useEffect, useRef, useState } from 'react';
import { appConfig } from '@/src/config/env';
import { dataServices } from '@/src/services';
import { applyPreviewFieldEdits } from '@/src/utils/visitPreview';
import {
  closeVoiceSocket,
  isActiveVoiceSocket,
  shouldBlockStart,
  shouldTransmitAudio,
} from '@/src/services/voiceConnectionPolicy';
import type { UserRole, VisitOutcome } from '@/src/types/domain';

export interface VisitPreview {
  visitDateTimeIso: string;
  visitStartIso?: string | null;
  visitEndIso?: string | null;
  customerComplaint?: string | null;
  partsUsed?: string[] | null;
  pendingActions?: string[] | null;
  submittedAtIso?: string | null;
  workPerformed: string;
  observations: string;
  diagnosis: string;
  outcome: string;
  incompleteReason?: string | null;
  requiredPartSku?: string | null;
  requiredPartName?: string | null;
  requiredQuantity?: number | null;
  additionalNotes?: string | null;
}

export interface PendingReport {
  confirmationId: string;
  report: VisitPreview;
  technician: string;
}

export interface PendingActionConfirmation {
  confirmationId: string;
  action: string;
  jobId: string;
  summary: string;
  message: string;
}

export interface PendingPurchaseConfirmation {
  confirmationId: string;
  partName: string;
  partSku: string;
  quantity: number;
  shortageQuantity: number;
  totalAmountInr: number;
  summary: string;
  message: string;
}

export interface PendingRevisitConfirmation {
  confirmationId: string;
  slotId: string;
  windowLabel: string;
  notes?: string | null;
}

export interface TranscriptTurn {
  id: string;
  speaker: 'technician' | 'assistant';
  text: string;
  timestampIso: string;
}

export type VoiceConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export type VoiceActivityState =
  | 'disconnected'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'muted'
  | 'awaiting_confirmation'
  | 'error';

export type LiveActivityStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export type LiveActivityCategory =
  | 'voice_session'
  | 'visit_reporting'
  | 'inventory_check'
  | 'purchase_request'
  | 'job_status';

export interface LiveSessionActivity {
  id: string;
  category: LiveActivityCategory;
  title: string;
  summary: string;
  status: LiveActivityStatus;
  timestampIso: string;
}

export interface UseGeminiLiveSessionOptions {
  jobId: string;
  userRole?: UserRole;
  technicianId?: string;
  technicianName?: string;
  onJobUpdated?: () => void;
}

export interface GeminiLiveSessionState {
  connectionState: VoiceConnectionState;
  voiceState: VoiceActivityState;
  statusMessage: string;
  isMuted: boolean;
  micLevel: number;
  transcript: TranscriptTurn[];
  pendingReport: PendingReport | null;
  pendingAction: PendingActionConfirmation | null;
  pendingPurchase: PendingPurchaseConfirmation | null;
  pendingRevisit: PendingRevisitConfirmation | null;
  isConfirming: boolean;
  errorMessage: string | null;
  savedMessage: string | null;
  sessionActivities: LiveSessionActivity[];
  isBackendMode: boolean;
  canStartSession: boolean;
  startSession: () => Promise<void>;
  stopSession: () => void;
  toggleMute: () => void;
  confirmReport: (approved: boolean) => void;
  confirmAction: (approved: boolean) => void;
  confirmPurchase: (approved: boolean) => void;
  confirmRevisit: (approved: boolean) => void;
  /** Edit the active preview. Voice and manual edits share this single state. */
  updateReportField: (fields: Record<string, string | number | string[] | null>) => void;
  clearTranscript: () => void;
}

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

function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index];
    sumSquares += sample * sample;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  return Math.min(1, rms * 4.5);
}

function mergeTranscriptChunk(
  current: TranscriptTurn[],
  speaker: 'technician' | 'assistant',
  chunkText: string,
  nowIso: string,
  nextId: () => string,
): TranscriptTurn[] {
  const trimmed = chunkText.trim();
  if (!trimmed) {
    return current;
  }

  const last = current[current.length - 1];
  if (last && last.speaker === speaker) {
    const elapsedMs = Date.parse(nowIso) - Date.parse(last.timestampIso);
    if (!Number.isNaN(elapsedMs) && elapsedMs < 12_000) {
      const separator = last.text.endsWith('-') || trimmed.startsWith(',') || trimmed.startsWith('.') ? '' : ' ';
      const updatedLast: TranscriptTurn = {
        ...last,
        text: `${last.text}${separator}${trimmed}`.replace(/\s+/g, ' ').trim(),
        timestampIso: nowIso,
      };
      return [...current.slice(0, -1), updatedLast];
    }
  }

  return [
    ...current.slice(-49),
    {
      id: nextId(),
      speaker,
      text: trimmed,
      timestampIso: nowIso,
    },
  ];
}

const createVoiceSessionId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `voice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

export interface VoiceStartupSession {
  id: string;
  startedAt: number;
}

export function useGeminiLiveSession({
  jobId,
  userRole,
  technicianId,
  technicianName,
  onJobUpdated,
}: UseGeminiLiveSessionOptions): GeminiLiveSessionState {
  const [connectionState, setConnectionState] = useState<VoiceConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState('Voice session inactive · ready to start');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [pendingReport, setPendingReport] = useState<PendingReport | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingActionConfirmation | null>(null);
  const [pendingPurchase, setPendingPurchase] = useState<PendingPurchaseConfirmation | null>(null);
  const [pendingRevisit, setPendingRevisit] = useState<PendingRevisitConfirmation | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [sessionActivities, setSessionActivities] = useState<LiveSessionActivity[]>([]);

  const socketRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const playbackRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPlaybackTimeRef = useRef(0);
  const pendingRef = useRef(false);
  const mutedRef = useRef(false);
  const counterRef = useRef(0);
  const lastSyncRef = useRef(0);
  const onJobUpdatedRef = useRef(onJobUpdated);
  const startupSessionRef = useRef<VoiceStartupSession | null>(null);
  const startingRef = useRef(false);
  const readyRef = useRef(false);
  const sessionGenerationRef = useRef(0);
  const connectionStateRef = useRef<VoiceConnectionState>('disconnected');
  const pendingReportRef = useRef<PendingReport | null>(null);
  const confirmationSentRef = useRef<string | null>(null);

  useEffect(() => {
    connectionStateRef.current = connectionState;
  }, [connectionState]);

  useEffect(() => {
    pendingReportRef.current = pendingReport;
  }, [pendingReport]);

  useEffect(() => {
    onJobUpdatedRef.current = onJobUpdated;
  }, [onJobUpdated]);

  const nextId = useCallback((prefix: string) => {
    counterRef.current += 1;
    return `${prefix}-${Date.now()}-${counterRef.current}`;
  }, []);

  const pushActivity = useCallback(
    (
      category: LiveActivityCategory,
      title: string,
      summary: string,
      status: LiveActivityStatus,
    ) => {
      const entry: LiveSessionActivity = {
        id: nextId('act'),
        category,
        title,
        summary,
        status,
        timestampIso: new Date().toISOString(),
      };
      setSessionActivities((current) => [entry, ...current.slice(0, 19)]);
    },
    [nextId],
  );

  const stopPlayback = useCallback(() => {
    playbackRef.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        // Ignore already-stopped audio nodes.
      }
    });
    playbackRef.current.clear();
    nextPlaybackTimeRef.current = 0;
    setIsSpeaking(false);
  }, []);

  const releaseAudio = useCallback(() => {
    processorRef.current?.disconnect();
    sourceRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    stopPlayback();
    processorRef.current = null;
    sourceRef.current = null;
    streamRef.current = null;
    setMicLevel(0);
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') {
      void context.close();
    }
  }, [stopPlayback]);

  const triggerThrottledSync = useCallback(() => {
    const now = Date.now();
    if (now - lastSyncRef.current < 3500) {
      return;
    }
    lastSyncRef.current = now;
    onJobUpdatedRef.current?.();
  }, []);

  const resetPendingState = useCallback(() => {
    pendingRef.current = false;
    readyRef.current = false;
    setPendingReport(null);
    setPendingAction(null);
    setPendingPurchase(null);
    setPendingRevisit(null);
    confirmationSentRef.current = null;
    setIsConfirming(false);
  }, []);

  const teardownSession = useCallback((preservePending = false) => {
    // Invalidate every callback captured by the previous socket.
    sessionGenerationRef.current += 1;
    startingRef.current = false;
    readyRef.current = false;
    releaseAudio();
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) {
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      socket.onopen = null;
      closeVoiceSocket(socket);
    }
    if (!preservePending) {
      resetPendingState();
    }
  }, [releaseAudio, resetPendingState]);

  const stopSession = useCallback(() => {
    // Keep the staged report reviewable and confirmable after disconnect.
    teardownSession(true);
    mutedRef.current = false;
    setIsMuted(false);
    setConnectionState('disconnected');
    setStatusMessage('Disconnected');
  }, [teardownSession]);

  // Reset and clean up when the job changes or the hook unmounts.
  useEffect(() => {
    teardownSession();
    setConnectionState('disconnected');
    setStatusMessage('Disconnected · ready to start');
    setTranscript([]);
    setErrorMessage(null);
    setSavedMessage(null);
    setSessionActivities([]);
    return () => {
      teardownSession();
    };
  }, [jobId, teardownSession]);

  const playPcm = useCallback(
    (base64Data: string) => {
      const context = contextRef.current;
      if (!context || context.state === 'closed') {
        return;
      }
      const binary = atob(base64Data);
      const pcm = new DataView(new ArrayBuffer(binary.length));
      for (let index = 0; index < binary.length; index += 1) {
        pcm.setUint8(index, binary.charCodeAt(index));
      }
      const frameCount = Math.floor(binary.length / 2);
      if (frameCount === 0) {
        return;
      }
      const audio = context.createBuffer(1, frameCount, 24_000);
      const channel = audio.getChannelData(0);
      for (let index = 0; index < frameCount; index += 1) {
        channel[index] = pcm.getInt16(index * 2, true) / 0x8000;
      }

      const source = context.createBufferSource();
      source.buffer = audio;
      source.connect(context.destination);

      const startAt = Math.max(context.currentTime + 0.01, nextPlaybackTimeRef.current);
      nextPlaybackTimeRef.current = startAt + audio.duration;

      playbackRef.current.add(source);
      setIsSpeaking(true);

      source.onended = () => {
        playbackRef.current.delete(source);
        if (playbackRef.current.size === 0) {
          setIsSpeaking(false);
          nextPlaybackTimeRef.current = 0;
          // Refresh persisted job records gently after AI finishes a spoken response
          // so any silent backend tool calls (check_stock / create_purchase_request / status updates) sync.
          triggerThrottledSync();
        }
      };

      source.start(startAt);
    },
    [triggerThrottledSync],
  );

  const emitStartupLog = useCallback((event: string, details: Record<string, unknown> = {}) => {
    const session = startupSessionRef.current;
    const elapsedMs = session ? performance.now() - session.startedAt : 0;
    console.info('[FixFlow voice startup]', {
      event,
      sessionId: session?.id ?? null,
      jobId,
      elapsedMs: Math.round(elapsedMs * 100) / 100,
      ...details,
    });
  }, [jobId]);

  const handleServerMessage = useCallback(
    (raw: string) => {
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      const nowIso = new Date().toISOString();

      if (message.type === 'audio_reset') {
        stopPlayback();
        setTranscript((current) => {
          const last = current[current.length - 1];
          return last?.speaker === 'assistant' ? current.slice(0, -1) : current;
        });
      } else if (message.type === 'status') {
        if (message.status === 'connected') {
          readyRef.current = true;
          emitStartupLog('gemini_ready_event_received');
          setConnectionState('connected');
          setStatusMessage('Voice session active · Hindi & English active');
          pushActivity(
            'voice_session',
            'Gemini Live connected',
            `Bound to ${jobId}. Microphone audio streaming is active.`,
            'completed',
          );
        } else if (message.status === 'connecting') {
          readyRef.current = false;
          setConnectionState('connecting');
          setStatusMessage(String(message.message ?? 'Opening Gemini Live session...'));
        } else if (message.status === 'error') {
          readyRef.current = false;
          emitStartupLog('gemini_ready_failed');
          const detail = String(message.message ?? 'Voice session failed.');
          setConnectionState('error');
          setStatusMessage('Connection failed');
          setErrorMessage(detail);
          releaseAudio();
          resetPendingState();
          pushActivity('voice_session', 'Voice connection failed', detail, 'failed');
        }
      } else if (message.type === 'revisit_confirmation') {
        pendingRef.current = true;
        setPendingRevisit({
          confirmationId: String(message.confirmationId),
          slotId: String(message.slotId),
          windowLabel: String(message.windowLabel),
          notes: message.notes ? String(message.notes) : null,
        });
        setIsConfirming(false);
        pushActivity(
          'job_status',
          'Revisit scheduling awaiting confirmation',
          `Selected slot: ${message.windowLabel}. Technician confirmation required.`,
          'in_progress',
        );
      } else if (message.type === 'transcription') {
        const speaker = message.speaker === 'output' ? 'assistant' : 'technician';
        const text = String(message.text ?? '').trim();
        if (text) {
          setTranscript((current) =>
            mergeTranscriptChunk(current, speaker, text, nowIso, () => nextId('turn')),
          );
        }
      } else if (message.type === 'audio' && typeof message.data === 'string') {
        playPcm(message.data);
      } else if (message.type === 'report_preview') {
        pendingRef.current = true;
        const preview = message.report as VisitPreview;
        setPendingReport({
          confirmationId: String(message.confirmationId),
          report: preview,
          technician: String(message.technician ?? 'Technician'),
        });
        setIsConfirming(false);
        const acknowledgement = String(message.acknowledgement ?? '');
        if (acknowledgement) {
          // Natural acknowledgement of the reported outcome, not a confirmation.
          setStatusMessage(acknowledgement);
          pushActivity(
            'visit_reporting',
            'Outcome acknowledged',
            acknowledgement,
            'completed',
          );
        }
        pushActivity(
          'visit_reporting',
          'Visit report prepared for review',
          `Outcome: ${preview.outcome}. Waiting for technician confirmation before saving.`,
          'in_progress',
        );
      } else if (message.type === 'report_updated') {
        // Voice and manual edits arrive here with the original confirmation ID.
        const confirmationId = String(message.confirmationId ?? '');
        setPendingReport((current) =>
          current && current.confirmationId === confirmationId
            ? {
                ...current,
                report: message.report as VisitPreview,
              }
            : current,
        );
        pushActivity(
          'visit_reporting',
          'Report preview updated',
          `${message.source === 'VOICE' ? 'Voice' : 'Manual'} correction applied to the same draft.`,
          'in_progress',
        );
      } else if (message.type === 'purchase_confirmation') {
        pendingRef.current = true;
        setPendingPurchase({
          confirmationId: String(message.confirmationId ?? ''),
          partName: String(message.partName ?? ''),
          partSku: String(message.partSku ?? ''),
          quantity: Number(message.quantity ?? 0),
          shortageQuantity: Number(message.shortageQuantity ?? 0),
          totalAmountInr: Number(message.totalAmountInr ?? 0),
          summary: String(message.summary ?? ''),
          message: String(message.message ?? ''),
        });
        setIsConfirming(false);
        pushActivity(
          'purchase_request',
          'Purchase request awaiting confirmation',
          String(message.summary ?? 'Confirm before anything is saved.'),
          'in_progress',
        );
      } else if (message.type === 'purchase_recorded') {
        pendingRef.current = false;
        setPendingPurchase(null);
        setIsConfirming(false);
        setSavedMessage('Purchase request saved and routed for manager approval.');
        pushActivity(
          'purchase_request',
          'Purchase request saved',
          'Awaiting manager approval. No supplier order was placed.',
          'completed',
        );
        onJobUpdatedRef.current?.();
      } else if (message.type === 'action_confirmation') {
        pendingRef.current = true;
        const summary = String(message.summary ?? '');
        setPendingAction({
          confirmationId: String(message.confirmationId),
          action: String(message.action),
          jobId: String(message.jobId),
          summary,
          message: String(message.message ?? ''),
        });
        setIsConfirming(false);
        pushActivity(
          'job_status',
          'Job completion awaiting confirmation',
          summary || 'Technician confirmation required before marking job completed.',
          'in_progress',
        );
      } else if (message.type === 'visit_recorded') {
        pendingRef.current = false;
        confirmationSentRef.current = null;
        const visitReport = message.visitReport as { id?: string; outcome?: string } | undefined;
        const purchaseRequest = message.purchaseRequest as
          | { id?: string; partName?: string; shortageQuantity?: number }
          | null
          | undefined;
        const visitId = visitReport?.id ?? '';
        setSavedMessage(`Visit ${visitId} saved successfully.`.trim());
        setPendingReport(null);
        setIsConfirming(false);
        pushActivity(
          'visit_reporting',
          `Visit report ${visitId || 'recorded'} saved`,
          `Confirmed by technician and persisted to ${jobId}.`,
          'completed',
        );
        if (purchaseRequest?.id) {
          pushActivity(
            'purchase_request',
            `Purchase request ${purchaseRequest.id} created`,
            `${purchaseRequest.partName ?? 'Spare part'} (shortage ${purchaseRequest.shortageQuantity ?? 1}) routed for manager approval.`,
            'in_progress',
          );
        }
        onJobUpdatedRef.current?.();
      } else if (message.type === 'job_status_updated') {
        pendingRef.current = false;
        setPendingAction(null);
        setPendingRevisit(null);
        const job = message.job as { status?: string } | undefined;
        const nextStatus = job?.status ?? 'COMPLETED';
        setSavedMessage(`Job status updated to ${nextStatus}.`);
        setPendingAction(null);
        setIsConfirming(false);
        pushActivity(
          'job_status',
          `Job status updated to ${nextStatus}`,
          `Technician confirmed status transition on ${jobId}.`,
          'completed',
        );
        onJobUpdatedRef.current?.();
      } else if (message.type === 'revisit_recorded') {
        pendingRef.current = false;
        setPendingRevisit(null);
        const revisit = message.revisit as { id?: string; proposedWindow?: string } | undefined;
        setSavedMessage(`Revisit ${revisit?.id || ''} confirmed for ${revisit?.proposedWindow || ''}.`);
        setPendingAction(null);
        setIsConfirming(false);
        pushActivity(
          'job_status',
          'Revisit scheduled',
          `Confirmed for ${revisit?.proposedWindow || 'selected window'} on ${jobId}.`,
          'completed',
        );
        onJobUpdatedRef.current?.();
      } else if (message.type === 'report_cancelled' || message.type === 'confirmation_cancelled') {
        pendingRef.current = false;
        confirmationSentRef.current = null;
        setPendingReport(null);
        setPendingAction(null);
        setPendingPurchase(null);
        setPendingRevisit(null);
        setIsConfirming(false);
        pushActivity(
          'visit_reporting',
          'Confirmation cancelled',
          'Technician declined saving the staged voice action.',
          'failed',
        );
      } else if (message.type === 'error') {
        const detail = String(message.message ?? 'Voice request failed.');
        setErrorMessage(detail);
        setIsConfirming(false);
        pushActivity('voice_session', 'Voice tool error', detail, 'failed');
      }
    },
    [jobId, nextId, playPcm, pushActivity, releaseAudio, resetPendingState, stopPlayback],
  );

  const startSession = useCallback(async () => {
    if (startingRef.current) {
      return;
    }
    const existingSocket = socketRef.current;
    if (shouldBlockStart(existingSocket, connectionStateRef.current === 'error')) {
      return;
    }
    if (existingSocket) {
      // A new session must not replay stale actions, but the preview stays on
      // screen for fresh technician review and confirmation.
      teardownSession(true);
    }

    startingRef.current = true;
    const generation = sessionGenerationRef.current + 1;
    sessionGenerationRef.current = generation;
    readyRef.current = false;
    setTranscript([]);
    setSessionActivities([]);

    const startupSession: VoiceStartupSession = {
      id: createVoiceSessionId(),
      startedAt: performance.now(),
    };
    startupSessionRef.current = startupSession;
    emitStartupLog('button_clicked');

    setErrorMessage(null);
    setSavedMessage(null);
    setIsMuted(false);
    mutedRef.current = false;
    setConnectionState('connecting');
    setStatusMessage('Requesting microphone access...');

    try {
      if (appConfig.dataSourceMode !== 'backend') {
        throw new Error(
          'Gemini Live requires backend mode (VITE_DATA_SOURCE=backend) connected to the FastAPI voice WebSocket.',
        );
      }
      if (userRole !== 'technician') {
        throw new Error('Select the technician workspace to start a live voice session.');
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone capture requires HTTPS or localhost.');
      }

      emitStartupLog('microphone_permission_requested');
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
      } catch (error) {
        emitStartupLog('microphone_permission_failed', {
          errorType: error instanceof Error ? error.name : 'unknown',
        });
        throw error;
      }
      if (sessionGenerationRef.current !== generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      emitStartupLog('microphone_permission_granted');
      streamRef.current = stream;

      emitStartupLog('audio_context_created');
      const context = new AudioContext();
      contextRef.current = context;
      await context.resume();
      if (sessionGenerationRef.current !== generation) {
        await context.close();
        return;
      }
      emitStartupLog('audio_context_ready');

      emitStartupLog('websocket_requested');
      const socketUrl = `${appConfig.wsBaseUrl}/ws/voice/${encodeURIComponent(jobId)}?demoRole=technician&sessionId=${encodeURIComponent(startupSession.id)}`;
      const socket = new WebSocket(socketUrl);
      socket.binaryType = 'arraybuffer';
      if (sessionGenerationRef.current !== generation) {
        closeVoiceSocket(socket);
        return;
      }
      socketRef.current = socket;

      const isCurrentSocket = () =>
        isActiveVoiceSocket(socketRef.current, socket) &&
        sessionGenerationRef.current === generation;

    socket.onmessage = (event: MessageEvent<string>) => {
      if (!isCurrentSocket()) {
        return;
      }
      try {
        console.debug('[FixFlow voice] WebSocket message received:', event.data.slice(0, 200));
        handleServerMessage(event.data);
      } catch (error) {
        console.error('[FixFlow voice] Error in handleServerMessage:', error);
        setIsConfirming(false);
      }
    };
      socket.onerror = () => {
        if (!isCurrentSocket()) {
          return;
        }
        emitStartupLog('websocket_error');
        setErrorMessage('Could not connect to the FastAPI Gemini Live WebSocket.');
        setConnectionState('error');
        setStatusMessage('Connection failed');
        pushActivity(
          'voice_session',
          'WebSocket connection error',
          `Failed to connect to ${appConfig.wsBaseUrl}/ws/voice/${jobId}.`,
          'failed',
        );
      };
      socket.onclose = () => {
        if (!isCurrentSocket()) {
          return;
        }
        emitStartupLog('websocket_closed');
        socketRef.current = null;
        readyRef.current = false;
        startingRef.current = false;
        releaseAudio();
        // Keep any staged report editable and confirmable after a disconnect.
        pendingRef.current = false;
        readyRef.current = false;
        setConnectionState((current) => (current === 'error' ? 'error' : 'disconnected'));
        setStatusMessage((current) => (current === 'Connection failed' ? current : 'Voice session inactive'));
      };
      socket.onopen = () => {
        if (!isCurrentSocket()) {
          return;
        }
        emitStartupLog('websocket_opened');

        // Build the capture graph immediately, but transmit only after the
        // backend sends {"type":"status","status":"connected"}.
        const source = context.createMediaStreamSource(stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          const socketIsActive = isCurrentSocket();
          if (
            !shouldTransmitAudio({
              socketIsActive,
              socketOpen: socket.readyState === WebSocket.OPEN,
              geminiReady: readyRef.current,
              muted: mutedRef.current,
            })
          ) {
            setMicLevel(0);
            return;
          }
          const samples = event.inputBuffer.getChannelData(0);
          setMicLevel(computeRmsLevel(samples));
          socket.send(resampleToPcm16(samples, context.sampleRate));
        };
        source.connect(processor);
        processor.connect(context.destination);
        sourceRef.current = source;
        processorRef.current = processor;
        emitStartupLog('microphone_stream_ready');
      };
    } catch (error) {
      if (sessionGenerationRef.current !== generation) {
        return;
      }
      emitStartupLog('startup_failed', {
        errorType: error instanceof Error ? error.name : 'unknown',
      });
      releaseAudio();
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) {
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.onopen = null;
        closeVoiceSocket(socket);
      }
      readyRef.current = false;
      resetPendingState();
      const message =
        error instanceof Error ? error.message : 'Unable to start Gemini Live session.';
      setConnectionState('error');
      setStatusMessage('Unable to start');
      setErrorMessage(message);
      pushActivity('voice_session', 'Session start failed', message, 'failed');
    } finally {
      if (sessionGenerationRef.current === generation) {
        startingRef.current = false;
      }
    }
  }, [
    emitStartupLog,
    handleServerMessage,
    jobId,
    pushActivity,
    releaseAudio,
    resetPendingState,
    teardownSession,
    userRole,
  ]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      if (next) {
        setMicLevel(0);
      }
      return next;
    });
  }, []);

  /**
   * Voice corrections and manual field edits both flow through this function,
   * so the same pending report state is updated in place. It never saves.
   */
  const updateReportField = useCallback(
    (fields: Record<string, string | number | string[] | null>) => {
      const active = pendingReportRef.current;
      if (!active) {
        return;
      }
      const result = applyPreviewFieldEdits(active.report, fields);
      if (!result.ok) {
        setErrorMessage(result.error ?? 'Unable to update the report preview.');
        return;
      }
      const updated: PendingReport = { ...active, report: result.preview };
      pendingReportRef.current = updated;
      setPendingReport(updated);
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'update_report',
            confirmationId: active.confirmationId,
            fields,
          }),
        );
      }
    },
    [],
  );

  const confirmReport = useCallback(
    async (approved: boolean) => {
      const active = pendingReportRef.current;
      if (!active || confirmationSentRef.current === active.confirmationId) {
        return;
      }
      if (!approved) {
        pendingReportRef.current = null;
        confirmationSentRef.current = null;
        setPendingReport(null);
        setIsConfirming(false);
        return;
      }
      confirmationSentRef.current = active.confirmationId;
      setIsConfirming(true);
      const socket = socketRef.current;
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'confirm_visit',
            confirmationId: active.confirmationId,
            approved: true,
          }),
        );
        return;
      }
      // Voice may have disconnected. The explicit button press still saves
      // through the normal REST path, so manual confirmation keeps working.
      try {
        const report = active.report;
        const result = await dataServices.jobs.submitVisitReport(jobId, {
          technicianId: technicianId ?? 'tech-01',
          technicianName: technicianName ?? 'Rohan Verma',
          visitDateTimeIso: report.visitDateTimeIso,
          visitStartIso: report.visitStartIso ?? undefined,
          visitEndIso: report.visitEndIso ?? undefined,
          customerComplaint: report.customerComplaint ?? undefined,
          partsUsed: report.partsUsed ?? undefined,
          pendingActions: report.pendingActions ?? undefined,
          workPerformed: report.workPerformed,
          observations: report.observations,
          diagnosis: report.diagnosis,
          outcome: report.outcome as VisitOutcome,
          incompleteReason: report.incompleteReason ?? undefined,
          requiredPartSku: report.requiredPartSku ?? undefined,
          requiredPartName: report.requiredPartName ?? undefined,
          requiredQuantity: report.requiredQuantity ?? undefined,
          additionalNotes: report.additionalNotes ?? undefined,
        });
        setSavedMessage(`Visit ${result.visitReport.id} saved successfully.`);
        setPendingReport(null);
        pendingReportRef.current = null;
        onJobUpdatedRef.current?.();
      } catch (error) {
        confirmationSentRef.current = null;
        setErrorMessage(
          error instanceof Error ? error.message : 'Unable to save the visit report.',
        );
      } finally {
        setIsConfirming(false);
      }
    },
    [jobId, technicianId, technicianName],
  );

  const confirmAction = useCallback((approved: boolean) => {
    if (!pendingAction || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }
    setIsConfirming(true);
    socketRef.current.send(
      JSON.stringify({
        type: 'confirm_action',
        confirmationId: pendingAction.confirmationId,
        approved,
      }),
    );
  }, [pendingAction]);

  const confirmPurchase = useCallback((approved: boolean) => {
    if (!pendingPurchase || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }
    setIsConfirming(true);
    socketRef.current.send(
      JSON.stringify({
        type: 'confirm_purchase',
        confirmationId: pendingPurchase.confirmationId,
        approved,
      }),
    );
  }, [pendingPurchase]);

  const confirmRevisit = useCallback((approved: boolean) => {
    if (!pendingRevisit || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }
    setIsConfirming(true);
    socketRef.current.send(
      JSON.stringify({
        type: 'confirm_revisit',
        confirmationId: pendingRevisit.confirmationId,
        approved,
      }),
    );
  }, [pendingRevisit]);

  const clearTranscript = useCallback(() => {
    setTranscript([]);
  }, []);

  const isBackendMode = appConfig.dataSourceMode === 'backend';
  const canStartSession = isBackendMode && userRole === 'technician';

  const voiceState: VoiceActivityState = (() => {
    if (connectionState === 'error') return 'error';
    if (connectionState === 'connecting') return 'connecting';
    if (connectionState === 'disconnected') return 'disconnected';
    if (pendingReport || pendingAction || pendingPurchase || pendingRevisit) return 'awaiting_confirmation';
    if (isSpeaking) return 'speaking';
    if (isMuted) return 'muted';
    return 'listening';
  })();

  return {
    connectionState,
    voiceState,
    statusMessage,
    isMuted,
    micLevel,
    transcript,
    pendingReport,
    pendingAction,
    pendingPurchase,
    pendingRevisit,
    isConfirming,
    errorMessage,
    savedMessage,
    sessionActivities,
    isBackendMode,
    canStartSession,
    startSession,
    stopSession,
    toggleMute,
    confirmReport,
    confirmAction,
    confirmPurchase,
    confirmRevisit,
    updateReportField,
    clearTranscript,
  };
}
