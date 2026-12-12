/**
 * Pure helpers for the Gemini Live browser session.
 *
 * Keeping these decisions out of the React hook makes the duplicate-start,
 * stale-socket, and audio-readiness rules directly testable without a DOM.
 */

export interface CloseableVoiceSocket {
  readyState: number;
  close: () => void;
}

export const VOICE_SOCKET_CLOSING = 2;

export function closeVoiceSocket(socket: CloseableVoiceSocket | null): void {
  if (!socket) {
    return;
  }
  if (socket.readyState < VOICE_SOCKET_CLOSING) {
    try {
      socket.close();
    } catch {
      // Closing an already-failed socket is safe to ignore.
    }
  }
}

export function isActiveVoiceSocket<T>(
  activeSocket: T | null,
  candidateSocket: T | null,
): boolean {
  return activeSocket !== null && activeSocket === candidateSocket;
}

export interface AudioTransmissionState {
  socketIsActive: boolean;
  socketOpen: boolean;
  geminiReady: boolean;
  muted: boolean;
}

/**
 * Audio may only leave the browser after the backend sends `status: connected`.
 *
 * A pending report preview does NOT suspend microphone streaming: the
 * technician must be able to correct the report by voice while it is open.
 * Mutations remain guarded server-side until the preview is resolved.
 */
export function shouldTransmitAudio(state: AudioTransmissionState): boolean {
  return state.socketIsActive && state.socketOpen && state.geminiReady && !state.muted;
}

/** A start request is a duplicate while a socket is opening or already open. */
export function shouldBlockStart(
  socket: CloseableVoiceSocket | null,
  hasError: boolean,
): boolean {
  if (!socket) {
    return false;
  }
  if (socket.readyState > 1) {
    return false;
  }
  return !hasError;
}
