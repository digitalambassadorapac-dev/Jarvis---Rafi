import type {
  AssistantState,
  JarvisStateSnapshot,
  SearchSource,
  TranscriptEntry,
} from '../core/types.ts';
import type { LiveClient } from '../services/LiveClient.ts';

function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function getStatusIconSvg(status: AssistantState): string {
  switch (status) {
    case 'disconnected':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><line x1="5.5" y1="14.5" x2="14.5" y2="5.5"/></svg>`;
    case 'requesting_mic':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="7" y="3" width="6" height="9" rx="3"/><path d="M4.5 10.5a5.5 5.5 0 0 0 11 0"/><line x1="10" y1="16" x2="10" y2="18.5"/></svg>`;
    case 'connecting':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M10 3.5a6.5 6.5 0 0 1 6.5 6.5"/><path d="M10 16.5A6.5 6.5 0 0 1 3.5 10"/><circle cx="10" cy="10" r="2.2"/></svg>`;
    case 'listening':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="7" y="3" width="6" height="9" rx="3"/><path d="M4.5 10.5a5.5 5.5 0 0 0 11 0"/><line x1="10" y1="16" x2="10" y2="18.5"/></svg>`;
    case 'thinking':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><line x1="13.2" y1="13.2" x2="17" y2="17"/></svg>`;
    case 'speaking':
      return `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><line x1="4" y1="8" x2="4" y2="12"/><line x1="8" y1="5" x2="8" y2="15"/><line x1="12" y1="3.5" x2="12" y2="16.5"/><line x1="16" y1="7" x2="16" y2="13"/></svg>`;
  }
}

export class HudController {
  private root: HTMLElement;
  private liveClient: LiveClient;
  private onEnterXr: () => void;
  private unsubscribe: (() => void) | null = null;

  // Cached DOM references
  private shellEl!: HTMLElement;
  private statusBadgeEl!: HTMLElement;
  private statusIconEl!: HTMLElement;
  private statusTextEl!: HTMLElement;
  private voiceHintEl!: HTMLElement;
  private sourcesToggleBtn!: HTMLButtonElement;
  private transcriptToggleBtn!: HTMLButtonElement;
  private xrBtn!: HTMLButtonElement;

  private captionTextEl!: HTMLElement;
  private errorBannerEl!: HTMLElement;
  private errorTitleEl!: HTMLElement;
  private errorDetailEl!: HTMLElement;

  private startBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private muteLabelEl!: HTMLElement;
  private endBtn!: HTMLButtonElement;
  private clearBtn!: HTMLButtonElement;

  private transcriptDrawerEl!: HTMLElement;
  private transcriptListEl!: HTMLElement;
  private transcriptEmptyEl!: HTMLElement;
  private drawerClearBtn!: HTMLButtonElement;

  private sourcesDrawerEl!: HTMLElement;
  private sourcesQueriesEl!: HTMLElement;
  private sourcesListEl!: HTMLElement;
  private sourcesEmptyEl!: HTMLElement;

  private lastTranscriptSignature = '';
  private lastSourcesSignature = '';

  constructor(root: HTMLElement, liveClient: LiveClient, onEnterXr: () => void) {
    this.root = root;
    this.liveClient = liveClient;
    this.onEnterXr = onEnterXr;
    this.mountDom();
    this.bindEvents();
    this.unsubscribe = this.liveClient.store.subscribe((snap) => this.render(snap));
  }

  private mountDom(): void {
    this.root.innerHTML = `
      <div class="hud-shell" data-testid="hud-shell">
        <header class="hud-topbar" aria-label="J.A.R.V.I.S. navigation and status">
          <div class="hud-brand">
            <span class="hud-wordmark">J.A.R.V.I.S.</span>
          </div>

          <div
            class="status-badge"
            data-testid="status-badge"
            data-state="disconnected"
            role="status"
            aria-live="polite"
          >
            <span class="status-icon" data-ref="status-icon"></span>
            <span class="status-label" data-ref="status-label">Disconnected</span>
          </div>

          <nav class="hud-actions" aria-label="Panels and display modes">
            <button
              type="button"
              class="hud-nav-btn"
              data-ref="btn-sources"
              aria-expanded="false"
              aria-controls="sources-panel"
            >
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
                <circle cx="9" cy="9" r="5.5" />
                <line x1="13.2" y1="13.2" x2="17" y2="17" />
              </svg>
              <span>Sources</span>
              <span class="nav-count" data-ref="sources-count" hidden>0</span>
            </button>

            <button
              type="button"
              class="hud-nav-btn"
              data-ref="btn-transcript"
              aria-expanded="false"
              aria-controls="transcript-drawer"
            >
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
                <path d="M3.5 5.5h13M3.5 10h9.5M3.5 14.5h11" stroke-linecap="round" />
              </svg>
              <span>Transcript</span>
              <span class="nav-count" data-ref="transcript-count" hidden>0</span>
            </button>

            <button
              type="button"
              class="hud-nav-btn hud-xr-btn"
              data-ref="btn-xr"
              aria-label="Enter XR view"
            >
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
                <rect x="2.5" y="5.5" width="15" height="9" rx="2.5" />
                <path d="M7.5 14.5l1.6-2.4a1.1 1.1 0 0 1 1.8 0l1.6 2.4" />
              </svg>
              <span>XR Mode</span>
            </button>
          </nav>
        </header>

        <aside
          id="sources-panel"
          class="hud-drawer hud-drawer-left"
          data-ref="sources-drawer"
          data-open="false"
          aria-label="Search Sources"
        >
          <div class="drawer-header">
            <div>
              <h2 class="drawer-title">Search Sources</h2>
              <p class="drawer-subtitle">Google Search grounding citations</p>
            </div>
            <button
              type="button"
              class="icon-close-btn"
              data-ref="btn-close-sources"
              aria-label="Close search sources panel"
            >
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <line x1="5" y1="5" x2="15" y2="15" />
                <line x1="15" y1="5" x2="5" y2="15" />
              </svg>
            </button>
          </div>
          <div class="sources-queries" data-ref="sources-queries" hidden></div>
          <div class="drawer-body">
            <div class="drawer-empty" data-ref="sources-empty">
              <p class="drawer-empty-title">No web sources cited yet</p>
              <p class="drawer-empty-copy">
                Ask J.A.R.V.I.S. about live news, weather, markets, or facts and verified source links will appear here automatically.
              </p>
            </div>
            <ul class="sources-list" data-ref="sources-list" hidden></ul>
          </div>
        </aside>

        <aside
          id="transcript-drawer"
          class="hud-drawer hud-drawer-right"
          data-ref="transcript-drawer"
          data-open="false"
          aria-label="Live Transcript"
        >
          <div class="drawer-header">
            <div>
              <h2 class="drawer-title">Live Transcript</h2>
              <p class="drawer-subtitle">Real-time speech log</p>
            </div>
            <div class="drawer-header-actions">
              <button
                type="button"
                class="drawer-text-btn"
                data-ref="btn-drawer-clear"
                disabled
              >
                Clear
              </button>
              <button
                type="button"
                class="icon-close-btn"
                data-ref="btn-close-transcript"
                aria-label="Close transcript drawer"
              >
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <line x1="5" y1="5" x2="15" y2="15" />
                  <line x1="15" y1="5" x2="5" y2="15" />
                </svg>
              </button>
            </div>
          </div>
          <div class="drawer-body" data-ref="transcript-scroll">
            <div class="drawer-empty" data-ref="transcript-empty">
              <p class="drawer-empty-title">Standing by for dialogue</p>
              <p class="drawer-empty-copy">
                Start a voice session to converse naturally with J.A.R.V.I.S. You may interrupt mid-sentence at any moment.
              </p>
            </div>
            <div
              class="transcript-list"
              data-ref="transcript-list"
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              hidden
            ></div>
          </div>
        </aside>

        <main class="hud-center-stage" aria-label="Voice assistant stage">
          <div class="hud-bottom-cluster">
            <div
              class="error-banner"
              data-ref="error-banner"
              data-testid="error-banner"
              role="alert"
              hidden
            >
              <div class="error-banner-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9">
                  <path d="M10 3L2.5 16.5h15L10 3z" stroke-linejoin="round" />
                  <line x1="10" y1="8" x2="10" y2="12" stroke-linecap="round" />
                  <circle cx="10" cy="14.5" r="0.8" fill="currentColor" stroke="none" />
                </svg>
              </div>
              <div class="error-banner-body">
                <p class="error-banner-title" data-ref="error-title"></p>
                <p class="error-banner-detail" data-ref="error-detail"></p>
              </div>
              <button
                type="button"
                class="icon-close-btn error-dismiss-btn"
                data-ref="btn-dismiss-error"
                aria-label="Dismiss error message"
              >
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <line x1="5" y1="5" x2="15" y2="15" />
                  <line x1="15" y1="5" x2="5" y2="15" />
                </svg>
              </button>
            </div>

            <div class="live-caption" data-ref="live-caption">
              <p class="live-caption-text" data-ref="caption-text">
                Speak naturally with J.A.R.V.I.S. — live search grounding &amp; barge-in ready.
              </p>
              <p class="live-voice-meta" data-ref="voice-meta">
                Voice: British Male Preset · Gemini Live Audio
              </p>
            </div>

            <div class="control-dock" role="toolbar" aria-label="Voice session controls">
              <button
                type="button"
                id="btn-start-session"
                class="dock-btn dock-btn-primary"
                data-ref="btn-start"
              >
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                  <rect x="7" y="2.5" width="6" height="9.5" rx="3" />
                  <path d="M4.5 10.5a5.5 5.5 0 0 0 11 0" stroke-linecap="round" />
                  <line x1="10" y1="16" x2="10" y2="18.5" stroke-linecap="round" />
                </svg>
                <span>Enable Microphone &amp; Start Session</span>
              </button>

              <div class="dock-secondary-group">
                <button
                  type="button"
                  id="btn-mute-mic"
                  class="dock-btn dock-btn-secondary"
                  data-ref="btn-mute"
                  aria-pressed="false"
                  disabled
                >
                  <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <rect x="7" y="2.5" width="6" height="9.5" rx="3" />
                    <path d="M4.5 10.5a5.5 5.5 0 0 0 11 0" stroke-linecap="round" />
                    <line x1="3.5" y1="16.5" x2="16.5" y2="3.5" stroke-linecap="round" class="mute-slash" />
                  </svg>
                  <span data-ref="mute-label">Mute Mic</span>
                </button>

                <button
                  type="button"
                  id="btn-end-session"
                  class="dock-btn dock-btn-danger"
                  data-ref="btn-end"
                  disabled
                >
                  <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <rect x="4.5" y="4.5" width="11" height="11" rx="2" />
                  </svg>
                  <span>End Session</span>
                </button>

                <button
                  type="button"
                  id="btn-clear-transcript"
                  class="dock-btn dock-btn-secondary"
                  data-ref="btn-clear"
                  disabled
                >
                  <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                    <path d="M4 6h12M7.5 6V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V6M6 6l.7 10a1.2 1.2 0 0 0 1.2 1.1h4.2a1.2 1.2 0 0 0 1.2-1.1L14 6" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                  <span>Clear Transcript</span>
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    `;

    const q = <T extends HTMLElement>(ref: string): T => {
      const el = this.root.querySelector<T>(`[data-ref="${ref}"]`);
      if (!el) throw new Error(`Missing HUD element: ${ref}`);
      return el;
    };

    this.shellEl = this.root.querySelector<HTMLElement>('.hud-shell')!;
    this.statusBadgeEl = this.root.querySelector<HTMLElement>('[data-testid="status-badge"]')!;
    this.statusIconEl = q('status-icon');
    this.statusTextEl = q('status-label');
    this.voiceHintEl = q('voice-meta');
    this.sourcesToggleBtn = q('btn-sources');
    this.transcriptToggleBtn = q('btn-transcript');
    this.xrBtn = q('btn-xr');

    this.captionTextEl = q('caption-text');
    this.errorBannerEl = q('error-banner');
    this.errorTitleEl = q('error-title');
    this.errorDetailEl = q('error-detail');

    this.startBtn = q('btn-start');
    this.muteBtn = q('btn-mute');
    this.muteLabelEl = q('mute-label');
    this.endBtn = q('btn-end');
    this.clearBtn = q('btn-clear');

    this.transcriptDrawerEl = q('transcript-drawer');
    this.transcriptListEl = q('transcript-list');
    this.transcriptEmptyEl = q('transcript-empty');
    this.drawerClearBtn = q('btn-drawer-clear');

    this.sourcesDrawerEl = q('sources-drawer');
    this.sourcesQueriesEl = q('sources-queries');
    this.sourcesListEl = q('sources-list');
    this.sourcesEmptyEl = q('sources-empty');
  }

  private bindEvents(): void {
    this.startBtn.addEventListener('click', () => {
      void this.liveClient.startSession();
    });

    this.muteBtn.addEventListener('click', () => {
      this.liveClient.toggleMute();
    });

    this.endBtn.addEventListener('click', () => {
      this.liveClient.endSession();
    });

    const handleClear = () => {
      this.liveClient.store.clearTranscript();
    };
    this.clearBtn.addEventListener('click', handleClear);
    this.drawerClearBtn.addEventListener('click', handleClear);

    this.transcriptToggleBtn.addEventListener('click', () => {
      this.liveClient.store.toggleTranscriptOpen();
    });

    this.sourcesToggleBtn.addEventListener('click', () => {
      this.liveClient.store.toggleSourcesOpen();
    });

    this.root
      .querySelector('[data-ref="btn-close-transcript"]')
      ?.addEventListener('click', () => {
        this.liveClient.store.setTranscriptOpen(false);
      });

    this.root
      .querySelector('[data-ref="btn-close-sources"]')
      ?.addEventListener('click', () => {
        this.liveClient.store.setSourcesOpen(false);
      });

    this.root
      .querySelector('[data-ref="btn-dismiss-error"]')
      ?.addEventListener('click', () => {
        this.liveClient.store.dismissErrors();
      });

    this.xrBtn.addEventListener('click', () => {
      this.onEnterXr();
    });
  }

  private render(snap: JarvisStateSnapshot): void {
    document.body.dataset.assistantState = snap.status;
    this.shellEl.hidden = snap.xrActive;

    // Prominent live status badge
    this.statusBadgeEl.dataset.state = snap.status;
    this.statusIconEl.innerHTML = getStatusIconSvg(snap.status);
    this.statusTextEl.textContent = snap.statusLabel;

    // Voice & grounding metadata line
    this.voiceHintEl.textContent = `Voice: ${snap.voiceLabel} · Google Search Grounding`;

    // Button states
    const isDisconnected = snap.status === 'disconnected';
    const isRequestingMic = snap.status === 'requesting_mic';
    const isActive = !isDisconnected && !isRequestingMic;

    this.startBtn.hidden = !isDisconnected && !isRequestingMic;
    this.startBtn.disabled = isRequestingMic;

    this.muteBtn.disabled = !isActive;
    this.muteBtn.setAttribute('aria-pressed', String(snap.isMuted));
    this.muteBtn.dataset.muted = String(snap.isMuted);
    this.muteLabelEl.textContent = snap.isMuted ? 'Unmute Mic' : 'Mute Mic';

    this.endBtn.disabled = isDisconnected;

    const hasTranscript = snap.transcript.length > 0;
    this.clearBtn.disabled = !hasTranscript;
    this.drawerClearBtn.disabled = !hasTranscript;

    // Nav counts & drawer toggles
    this.transcriptToggleBtn.setAttribute('aria-expanded', String(snap.transcriptOpen));
    this.transcriptDrawerEl.dataset.open = String(snap.transcriptOpen);
    this.transcriptDrawerEl.inert = !snap.transcriptOpen;
    this.transcriptDrawerEl.setAttribute('aria-hidden', String(!snap.transcriptOpen));
    const transcriptCountEl = this.root.querySelector<HTMLElement>('[data-ref="transcript-count"]');
    if (transcriptCountEl) {
      transcriptCountEl.hidden = snap.transcript.length === 0;
      transcriptCountEl.textContent = String(snap.transcript.length);
    }

    this.sourcesToggleBtn.setAttribute('aria-expanded', String(snap.sourcesOpen));
    this.sourcesDrawerEl.dataset.open = String(snap.sourcesOpen);
    this.sourcesDrawerEl.inert = !snap.sourcesOpen;
    this.sourcesDrawerEl.setAttribute('aria-hidden', String(!snap.sourcesOpen));
    const sourcesCountEl = this.root.querySelector<HTMLElement>('[data-ref="sources-count"]');
    if (sourcesCountEl) {
      sourcesCountEl.hidden = snap.sources.length === 0;
      sourcesCountEl.textContent = String(snap.sources.length);
    }

    // Actionable microphone / session error banner
    if (snap.error) {
      this.errorBannerEl.hidden = false;
      this.errorTitleEl.textContent = snap.error.title;
      this.errorDetailEl.textContent = snap.error.detail;
    } else if (snap.sessionError) {
      this.errorBannerEl.hidden = false;
      this.errorTitleEl.textContent = 'Live Session Error';
      this.errorDetailEl.textContent = snap.sessionError;
    } else {
      this.errorBannerEl.hidden = true;
    }

    // Center contextual caption
    const latestEntry = snap.transcript[snap.transcript.length - 1];
    if (snap.status === 'requesting_mic') {
      this.captionTextEl.textContent =
        'Awaiting microphone permission in your browser prompt...';
    } else if (snap.status === 'connecting') {
      this.captionTextEl.textContent =
        'Establishing bidirectional audio link with J.A.R.V.I.S....';
    } else if (snap.isMuted && isActive) {
      this.captionTextEl.textContent =
        'Microphone muted. Unmute to resume speaking with J.A.R.V.I.S.';
    } else if (latestEntry && isActive) {
      const speaker = latestEntry.role === 'user' ? 'You' : 'J.A.R.V.I.S.';
      this.captionTextEl.textContent = `${speaker}: ${latestEntry.text}`;
    } else if (snap.status === 'listening') {
      this.captionTextEl.textContent =
        'At your service. Speak naturally — ask about news, weather, markets, or anything else.';
    } else if (snap.status === 'thinking') {
      this.captionTextEl.textContent = 'Checking live information and formulating a response...';
    } else {
      this.captionTextEl.textContent =
        'Enable your microphone to begin a real-time voice conversation with J.A.R.V.I.S.';
    }

    this.renderTranscript(snap.transcript);
    this.renderSources(snap.sources, snap.activeQueries);
  }

  private renderTranscript(entries: TranscriptEntry[]): void {
    const signature = entries
      .map((e) => `${e.id}:${e.text}:${e.finalized}:${Boolean(e.interrupted)}`)
      .join('|');
    if (signature === this.lastTranscriptSignature) return;
    this.lastTranscriptSignature = signature;

    if (entries.length === 0) {
      this.transcriptEmptyEl.hidden = false;
      this.transcriptListEl.hidden = true;
      this.transcriptListEl.innerHTML = '';
      return;
    }

    this.transcriptEmptyEl.hidden = true;
    this.transcriptListEl.hidden = false;

    const fragment = document.createDocumentFragment();
    for (const entry of entries) {
      const item = document.createElement('article');
      item.className = `transcript-item transcript-${entry.role}`;

      const header = document.createElement('div');
      header.className = 'transcript-meta';

      const speaker = document.createElement('span');
      speaker.className = 'transcript-speaker';
      speaker.textContent = entry.role === 'user' ? 'You' : 'J.A.R.V.I.S.';

      const time = document.createElement('time');
      time.className = 'transcript-time';
      time.textContent = formatTime(entry.timestamp);

      header.append(speaker, time);

      if (entry.interrupted) {
        const sep = document.createElement('span');
        sep.className = 'transcript-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '·';

        const note = document.createElement('span');
        note.className = 'transcript-interrupted';
        note.textContent = 'Interrupted';
        header.append(sep, note);
      }

      const body = document.createElement('p');
      body.className = 'transcript-text';
      body.textContent = entry.text;

      item.append(header, body);
      fragment.append(item);
    }

    this.transcriptListEl.replaceChildren(fragment);

    const scrollContainer = this.root.querySelector<HTMLElement>('[data-ref="transcript-scroll"]');
    if (scrollContainer) {
      scrollContainer.scrollTop = scrollContainer.scrollHeight;
    }
  }

  private renderSources(sources: SearchSource[], queries: string[]): void {
    const signature =
      queries.join(',') +
      '::' +
      sources.map((s) => `${s.uri}|${s.title}|${s.timestamp}`).join(';');
    if (signature === this.lastSourcesSignature) return;
    this.lastSourcesSignature = signature;

    if (queries.length > 0) {
      this.sourcesQueriesEl.hidden = false;
      this.sourcesQueriesEl.textContent = `Recent queries: ${queries.join(' · ')}`;
    } else {
      this.sourcesQueriesEl.hidden = true;
      this.sourcesQueriesEl.textContent = '';
    }

    if (sources.length === 0) {
      this.sourcesEmptyEl.hidden = false;
      this.sourcesListEl.hidden = true;
      this.sourcesListEl.innerHTML = '';
      return;
    }

    this.sourcesEmptyEl.hidden = true;
    this.sourcesListEl.hidden = false;

    const fragment = document.createDocumentFragment();
    for (const source of sources) {
      const li = document.createElement('li');
      li.className = 'source-item';

      const link = document.createElement('a');
      link.className = 'source-link';
      link.href = source.uri;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';

      const title = document.createElement('span');
      title.className = 'source-title';
      title.textContent = source.title;

      const meta = document.createElement('span');
      meta.className = 'source-domain';
      meta.textContent = source.query
        ? `${source.domain} · ${source.query}`
        : source.domain;

      link.append(title, meta);
      li.append(link);
      fragment.append(li);
    }

    this.sourcesListEl.replaceChildren(fragment);
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
