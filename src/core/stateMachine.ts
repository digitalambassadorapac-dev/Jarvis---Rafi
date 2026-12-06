import {
  ASSISTANT_STATE_LABELS,
  type AssistantState,
  type JarvisStateSnapshot,
  type MicErrorInfo,
  type SearchSource,
  type TranscriptEntry,
} from './types.ts';

export type JarvisListener = (snapshot: JarvisStateSnapshot) => void;

/**
 * Classifies browser getUserMedia / microphone errors into clear, actionable
 * user-facing messages.
 */
export function classifyMicError(
  error: unknown,
  isSecureContext: boolean = true,
  hasMediaDevices: boolean = true,
): MicErrorInfo {
  if (!isSecureContext) {
    return {
      code: 'insecure_context',
      title: 'Secure Context Required',
      detail:
        'Microphone access requires HTTPS or localhost. Open this app over a secure connection and try again.',
    };
  }

  if (!hasMediaDevices) {
    return {
      code: 'unsupported',
      title: 'Microphone Unavailable',
      detail:
        'This browser does not expose audio capture APIs (navigator.mediaDevices.getUserMedia).',
    };
  }

  const errObj =
    typeof error === 'object' && error !== null
      ? (error as { name?: string; message?: string })
      : {};
  const name = errObj.name ?? '';
  const msg = errObj.message ?? '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    /permission|denied/i.test(msg)
  ) {
    return {
      code: 'permission_denied',
      title: 'Microphone Permission Denied',
      detail:
        'Microphone access was blocked. Allow microphone permission in your browser site settings, then click "Enable Microphone & Start Session" again.',
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'no_microphone',
      title: 'No Microphone Detected',
      detail:
        'No active audio input device was found. Connect or select a microphone in your system settings and try again.',
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'hardware_in_use',
      title: 'Microphone Busy or Unreadable',
      detail:
        'Another application may be exclusively using your microphone. Close other audio apps and retry.',
    };
  }

  return {
    code: 'unknown',
    title: 'Unable to Access Microphone',
    detail:
      msg.trim() ||
      'An unexpected error occurred while initializing microphone capture.',
  };
}

function appendStreamingText(existing: string, delta: string): string {
  if (!delta) return existing;
  if (!existing) return delta.trimStart();
  if (delta.startsWith(existing)) return delta;
  // Avoid double spaces when Gemini sends space-prefixed tokens
  if (existing.endsWith(' ') && delta.startsWith(' ')) {
    return existing + delta.slice(1);
  }
  return existing + delta;
}

export class JarvisStore {
  private status: AssistantState = 'disconnected';
  private isMuted = false;
  private voiceLabel = 'British Male Preset';
  private transcript: TranscriptEntry[] = [];
  private sources: SearchSource[] = [];
  private activeQueries: string[] = [];
  private error: MicErrorInfo | null = null;
  private sessionError: string | null = null;
  private transcriptOpen = false;
  private sourcesOpen = false;
  private xrActive = false;
  private nextEntryId = 1;
  private listeners = new Set<JarvisListener>();

  subscribe(listener: JarvisListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): JarvisStateSnapshot {
    return {
      status: this.status,
      statusLabel: ASSISTANT_STATE_LABELS[this.status],
      isMuted: this.isMuted,
      voiceLabel: this.voiceLabel,
      transcript: this.transcript.map((e) => ({ ...e })),
      sources: this.sources.map((s) => ({ ...s })),
      activeQueries: [...this.activeQueries],
      error: this.error ? { ...this.error } : null,
      sessionError: this.sessionError,
      transcriptOpen: this.transcriptOpen,
      sourcesOpen: this.sourcesOpen,
      xrActive: this.xrActive,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  beginMicRequest(): void {
    this.error = null;
    this.sessionError = null;
    this.status = 'requesting_mic';
    this.emit();
  }

  setMicDenied(errorInfo: MicErrorInfo): void {
    this.error = errorInfo;
    this.status = 'disconnected';
    this.isMuted = false;
    this.emit();
  }

  beginConnecting(): void {
    this.error = null;
    this.sessionError = null;
    this.status = 'connecting';
    this.emit();
  }

  setConnected(voiceLabel?: string): void {
    if (voiceLabel) {
      this.voiceLabel = voiceLabel;
    }
    this.error = null;
    this.sessionError = null;
    this.status = 'listening';
    this.emit();
  }

  setStatus(nextStatus: AssistantState): void {
    if (this.status === nextStatus) return;
    this.status = nextStatus;
    this.emit();
  }

  setSessionError(message: string): void {
    this.sessionError = message;
    this.status = 'disconnected';
    this.isMuted = false;
    this.finalizeAllTurns();
    this.emit();
  }

  dismissErrors(): void {
    if (!this.error && !this.sessionError) return;
    this.error = null;
    this.sessionError = null;
    this.emit();
  }

  endSession(): void {
    this.status = 'disconnected';
    this.isMuted = false;
    this.finalizeAllTurns();
    this.emit();
  }

  toggleMute(): boolean {
    if (this.status === 'disconnected' || this.status === 'requesting_mic') {
      return this.isMuted;
    }
    this.isMuted = !this.isMuted;
    this.emit();
    return this.isMuted;
  }

  setMuted(muted: boolean): void {
    if (this.isMuted === muted) return;
    this.isMuted = muted;
    this.emit();
  }

  appendUserTranscript(delta: string, now: number = Date.now()): void {
    if (!delta) return;
    this.finalizeRole('assistant');
    const last = this.transcript[this.transcript.length - 1];
    if (last && last.role === 'user' && !last.finalized) {
      last.text = appendStreamingText(last.text, delta);
    } else {
      const cleaned = delta.trimStart();
      if (!cleaned) return;
      this.transcript.push({
        id: `entry-${this.nextEntryId++}`,
        role: 'user',
        text: cleaned,
        timestamp: now,
        finalized: false,
      });
    }
    if (this.status === 'listening' || this.status === 'speaking') {
      this.status = 'listening';
    }
    this.emit();
  }

  appendAssistantTranscript(delta: string, now: number = Date.now()): void {
    if (!delta) return;
    this.finalizeRole('user');
    const last = this.transcript[this.transcript.length - 1];
    if (last && last.role === 'assistant' && !last.finalized) {
      last.text = appendStreamingText(last.text, delta);
    } else {
      const cleaned = delta.trimStart();
      if (!cleaned) return;
      this.transcript.push({
        id: `entry-${this.nextEntryId++}`,
        role: 'assistant',
        text: cleaned,
        timestamp: now,
        finalized: false,
      });
    }
    this.emit();
  }

  handleModelAudioStart(): void {
    if (this.status === 'disconnected') return;
    this.finalizeRole('user');
    this.status = 'speaking';
    this.emit();
  }

  handleThinkingOrSearching(): void {
    if (this.status === 'disconnected') return;
    this.finalizeRole('user');
    if (this.status !== 'speaking') {
      this.status = 'thinking';
      this.emit();
    }
  }

  handleBargeInInterruption(): void {
    const last = this.transcript[this.transcript.length - 1];
    if (last && last.role === 'assistant' && !last.finalized) {
      last.finalized = true;
      last.interrupted = true;
    }
    if (this.status !== 'disconnected') {
      this.status = 'listening';
    }
    this.emit();
  }

  handleTurnComplete(): void {
    this.finalizeAllTurns();
    if (this.status !== 'disconnected' && this.status !== 'speaking') {
      this.status = 'listening';
    }
    this.emit();
  }

  handlePlaybackDrained(): void {
    if (this.status === 'speaking') {
      this.status = 'listening';
      this.emit();
    }
  }

  addGroundingSources(sources: SearchSource[], queries: string[] = []): void {
    let changed = false;

    if (queries.length > 0) {
      this.activeQueries = Array.from(new Set([...queries, ...this.activeQueries])).slice(0, 6);
      changed = true;
    }

    if (sources.length > 0) {
      const existingByUri = new Map(this.sources.map((s) => [s.uri, s]));
      for (const source of sources) {
        existingByUri.set(source.uri, source);
      }
      this.sources = Array.from(existingByUri.values()).sort(
        (a, b) => b.timestamp - a.timestamp,
      );
      this.sourcesOpen = true;
      changed = true;
    }

    if (changed) {
      this.emit();
    }
  }

  clearTranscript(): void {
    if (this.transcript.length === 0) return;
    this.transcript = [];
    this.emit();
  }

  clearSources(): void {
    if (this.sources.length === 0 && this.activeQueries.length === 0) return;
    this.sources = [];
    this.activeQueries = [];
    this.emit();
  }

  setTranscriptOpen(open: boolean): void {
    if (this.transcriptOpen === open) return;
    this.transcriptOpen = open;
    this.emit();
  }

  toggleTranscriptOpen(): void {
    this.setTranscriptOpen(!this.transcriptOpen);
  }

  setSourcesOpen(open: boolean): void {
    if (this.sourcesOpen === open) return;
    this.sourcesOpen = open;
    this.emit();
  }

  toggleSourcesOpen(): void {
    this.setSourcesOpen(!this.sourcesOpen);
  }

  setXrActive(active: boolean): void {
    if (this.xrActive === active) return;
    this.xrActive = active;
    this.emit();
  }

  private finalizeRole(role: 'user' | 'assistant'): void {
    for (let i = this.transcript.length - 1; i >= 0; i--) {
      if (this.transcript[i].role === role && !this.transcript[i].finalized) {
        this.transcript[i].finalized = true;
      }
    }
  }

  private finalizeAllTurns(): void {
    for (const entry of this.transcript) {
      entry.finalized = true;
    }
  }
}
