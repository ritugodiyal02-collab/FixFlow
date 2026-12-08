import { useCallback, useEffect, useRef, useState } from 'react';
import { appConfig } from '@/src/config/env';
import type { UserRole } from '@/src/types/domain';

export interface VisitPreview {
  visitDateTimeIso: string;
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

export function useGeminiLiveSession({
  jobId,
  userRole,
  onJobUpdated,
}: UseGeminiLiveSessionOptions): GeminiLiveSessionState {
  const [connectionState, setConnectionState] = useState<VoiceConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState('Disconnected · ready to start');
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [pendingReport, setPendingReport] = useState<PendingReport | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingActionConfirmation | null>(null);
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

  const stopSession = useCallback(() => {
    releaseAudio();
    pendingRef.current = false;
    mutedRef.current = false;
    setIsMuted(false);
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close();
    }
    setConnectionState('disconnected');
    setStatusMessage('Disconnected');
    setPendingReport(null);
    setPendingAction(null);
    setIsConfirming(false);
  }, [releaseAudio]);

  // Reset and clean up when job changes or unmounts
  useEffect(() => {
    return () => {
      releaseAudio();
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close();
      }
    };
  }, [jobId, releaseAudio]);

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
          setConnectionState('connected');
          setStatusMessage('Connected · Hindi & English active');
          pushActivity(
            'voice_session',
            'Gemini Live connected',
            `Bound to ${jobId}. Microphone audio streaming is active.`,
            'completed',
          );
        } else if (message.status === 'connecting') {
          setConnectionState('connecting');
          setStatusMessage('Opening Gemini Live session...');
        } else if (message.status === 'error') {
          const detail = String(message.message ?? 'Voice session failed.');
          setConnectionState('error');
          setStatusMessage('Connection failed');
          setErrorMessage(detail);
          releaseAudio();
          pushActivity('voice_session', 'Voice connection failed', detail, 'failed');
        }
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
        pushActivity(
          'visit_reporting',
          'Visit report prepared for review',
          `Outcome: ${preview.outcome}. Waiting for technician confirmation before saving.`,
          'in_progress',
        );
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
      } else if (message.type === 'report_cancelled' || message.type === 'confirmation_cancelled') {
        pendingRef.current = false;
        setPendingReport(null);
        setPendingAction(null);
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
    [jobId, nextId, playPcm, pushActivity, releaseAudio, stopPlayback],
  );

  const startSession = useCallback(async () => {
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
        if (socketRef.current === socket) {
          socketRef.current = null;
          releaseAudio();
          setConnectionState((current) => (current === 'error' ? 'error' : 'disconnected'));
          setStatusMessage((current) => (current === 'Connection failed' ? current : 'Disconnected'));
        }
      };
      socket.onopen = () => {
        const source = context.createMediaStreamSource(stream);
        const processor = context.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
          const samples = event.inputBuffer.getChannelData(0);
          if (socket.readyState !== WebSocket.OPEN || pendingRef.current || mutedRef.current) {
            setMicLevel(0);
            return;
          }
          setMicLevel(computeRmsLevel(samples));
          socket.send(resampleToPcm16(samples, context.sampleRate));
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
      const message =
        error instanceof Error ? error.message : 'Unable to start Gemini Live session.';
      setConnectionState('error');
      setStatusMessage('Unable to start');
      setErrorMessage(message);
      pushActivity('voice_session', 'Session start failed', message, 'failed');
    }
  }, [handleServerMessage, jobId, pushActivity, releaseAudio, userRole]);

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

  const confirmReport = useCallback((approved: boolean) => {
    if (!pendingReport || socketRef.current?.readyState !== WebSocket.OPEN) {
      return;
    }
    setIsConfirming(true);
    socketRef.current.send(
      JSON.stringify({
        type: 'confirm_visit',
        confirmationId: pendingReport.confirmationId,
        approved,
      }),
    );
  }, [pendingReport]);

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

  const clearTranscript = useCallback(() => {
    setTranscript([]);
  }, []);

  const isBackendMode = appConfig.dataSourceMode === 'backend';
  const canStartSession = isBackendMode && userRole === 'technician';

  const voiceState: VoiceActivityState = (() => {
    if (connectionState === 'error') return 'error';
    if (connectionState === 'connecting') return 'connecting';
    if (connectionState === 'disconnected') return 'disconnected';
    if (pendingReport || pendingAction) return 'awaiting_confirmation';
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
    clearTranscript,
  };
}
