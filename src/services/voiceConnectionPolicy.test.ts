import assert from 'node:assert/strict';
import test from 'node:test';
import {
  closeVoiceSocket,
  isActiveVoiceSocket,
  shouldBlockStart,
  shouldTransmitAudio,
} from '@/src/services/voiceConnectionPolicy';

function fakeSocket(readyState: number) {
  return {
    readyState,
    closed: false,
    close() {
      this.closed = true;
      this.readyState = 3;
    },
  };
}

test('audio is blocked until Gemini sends the connected event', () => {
  const base = {
    socketIsActive: true,
    socketOpen: true,
    muted: false,
  };

  assert.equal(shouldTransmitAudio({ ...base, geminiReady: false }), false);
  assert.equal(shouldTransmitAudio({ ...base, geminiReady: true }), true);
});

test('audio is blocked when the socket is stale or muted', () => {
  const readyState = {
    socketIsActive: true,
    socketOpen: true,
    geminiReady: true,
    muted: false,
  };

  assert.equal(shouldTransmitAudio({ ...readyState, socketIsActive: false }), false);
  assert.equal(shouldTransmitAudio({ ...readyState, socketOpen: false }), false);
  assert.equal(shouldTransmitAudio({ ...readyState, muted: true }), false);
});

test('audio stays active while a report preview is pending', () => {
  // Pending confirmations are deliberately not part of the audio gate. Voice
  // corrections must keep streaming while the preview is open.
  const base = {
    socketIsActive: true,
    socketOpen: true,
    geminiReady: true,
    muted: false,
  };
  assert.equal(shouldTransmitAudio(base), true);
});

test('stale socket callbacks cannot be treated as the active session', () => {
  const oldSocket = fakeSocket(1);
  const newSocket = fakeSocket(0);

  assert.equal(isActiveVoiceSocket(newSocket, oldSocket), false);
  assert.equal(isActiveVoiceSocket(newSocket, newSocket), true);
  assert.equal(isActiveVoiceSocket(null, oldSocket), false);
});

test('duplicate starts are blocked while a socket is connecting or open', () => {
  assert.equal(shouldBlockStart(null, false), false);
  assert.equal(shouldBlockStart(fakeSocket(0), false), true);
  assert.equal(shouldBlockStart(fakeSocket(1), false), true);
  assert.equal(shouldBlockStart(fakeSocket(3), false), false);
  assert.equal(shouldBlockStart(fakeSocket(1), true), false);
});

test('closing a socket is idempotent and skips already-closed sockets', () => {
  const connecting = fakeSocket(0);
  closeVoiceSocket(connecting);
  assert.equal(connecting.closed, true);

  const closed = fakeSocket(3);
  closeVoiceSocket(closed);
  assert.equal(closed.closed, false);

  closeVoiceSocket(null);
});
