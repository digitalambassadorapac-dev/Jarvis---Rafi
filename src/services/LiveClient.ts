import { VoiceAudioEngine } from '../audio/VoiceAudioEngine.ts';
import { JarvisStore, classifyMicError } from '../core/stateMachine.ts';
import type {
  AudioLevels,
  ClientToServerMessage,
  ServerToClientMessage,
} from '../core/types.ts';

export class LiveClient {
  readonly store: JarvisStore;
  private audio: VoiceAudioEngine;
  private ws: WebSocket | null = null;
  private intentionallyClosing = false;

  constructor(store: JarvisStore) {
    this.store = store;
    this.audio = new VoiceAudioEngine({
      onAudioChunk: (base64Pcm16k) => {
        this.send({ type: 'audio', data: base64Pcm16k });
      },
      onUserSpeechEnded: () => {
        const snap = this.store.getSnapshot();
        if (snap.status === 'listening') {
          this.store.handleThinkingOrSearching();
        }
      },
      onPlaybackStart: () => {
        this.store.handleModelAudioStart();
      },
      onPlaybackDrained: () => {
        this.store.handlePlaybackDrained();
      },
    });
  }

  getAudioLevels(): AudioLevels {
    return this.audio.getLevels();
  }

  async startSession(): Promise<void> {
    const snap = this.store.getSnapshot();
    if (snap.status !== 'disconnected') {
      return;
    }

    this.intentionallyClosing = false;
    this.store.beginMicRequest();

    try {
      await this.audio.requestMicrophone();
    } catch (err) {
      const info = classifyMicError(
        err,
        window.isSecureContext,
        Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      );
      this.audio.stopAll();
      this.store.setMicDenied(info);
      return;
    }

    this.store.beginConnecting();

    try {
      await this.audio.startCaptureAndPlayback();
      await this.openWebSocket();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to connect to J.A.R.V.I.S. live service.';
      this.cleanup(false);
      this.store.setSessionError(message);
    }
  }

  private openWebSocket(): Promise<void> {
    return new Promise((resolve, reject) => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/api/live`;
      const ws = new WebSocket(url);
      this.ws = ws;

      let settled = false;

      ws.onopen = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onmessage = (event) => {
        let msg: ServerToClientMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerToClientMessage;
        } catch {
          return;
        }
        this.handleServerMessage(msg);
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Could not establish live audio WebSocket connection.'));
        }
      };

      ws.onclose = () => {
        this.ws = null;
        if (!settled) {
          settled = true;
          reject(new Error('Live audio connection closed before session initialized.'));
          return;
        }
        if (!this.intentionallyClosing) {
          const current = this.store.getSnapshot();
          this.audio.stopAll();
          if (current.status !== 'disconnected' && !current.sessionError) {
            this.store.endSession();
          }
        }
      };
    });
  }

  private handleServerMessage(msg: ServerToClientMessage): void {
    switch (msg.type) {
      case 'connected':
        this.store.setConnected(msg.voiceDisplayName || msg.voiceName);
        break;
      case 'audio':
        this.audio.enqueueOutputAudio(msg.data);
        break;
      case 'input_transcript':
        this.store.appendUserTranscript(msg.text);
        break;
      case 'output_transcript':
        this.store.appendAssistantTranscript(msg.text);
        break;
      case 'interrupted':
        this.audio.interruptPlayback();
        this.store.handleBargeInInterruption();
        break;
      case 'status_hint':
        if (msg.phase === 'thinking') {
          this.store.handleThinkingOrSearching();
        } else if (msg.phase === 'speaking') {
          this.store.handleModelAudioStart();
        } else {
          this.store.setStatus('listening');
        }
        break;
      case 'grounding':
        this.store.addGroundingSources(msg.sources, msg.queries);
        break;
      case 'turn_complete':
        this.store.handleTurnComplete();
        break;
      case 'error':
        this.cleanup(false);
        this.store.setSessionError(msg.message);
        break;
    }
  }

  toggleMute(): void {
    const muted = this.store.toggleMute();
    this.audio.setMuted(muted);
  }

  endSession(): void {
    this.cleanup(true);
    this.store.endSession();
  }

  private send(payload: ClientToServerMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private cleanup(sendEndSignal: boolean): void {
    this.intentionallyClosing = true;
    if (sendEndSignal && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({ type: 'end' });
    }
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client ended session');
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.audio.stopAll();
  }

  dispose(): void {
    this.cleanup(true);
  }
}
