import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as xb from 'xrblocks';
import type { JarvisStateSnapshot } from '../core/types.ts';
import type { LiveClient } from '../services/LiveClient.ts';
import { JarvisOrb } from './JarvisOrb.ts';

const DESKTOP_ORB_POS = new THREE.Vector3(0, 1.56, -0.96);
const DESKTOP_CAMERA_LOOK = new THREE.Vector3(0, 1.5, -0.96);
const XR_ORB_POS = new THREE.Vector3(0, 1.48, -1.25);

/**
 * XR Blocks scene hosting the 3D J.A.R.V.I.S. audio waveform orb, PBR studio
 * lighting, and spatial UI cards when running in WebXR or the XR simulator.
 */
export class JarvisScene extends xb.Script {
  private liveClient: LiveClient;
  private orb: JarvisOrb;
  private unsubscribeStore: (() => void) | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  private xrControlCard: xb.UICard | null = null;
  private xrStatusText: xb.UIText | null = null;
  private xrTranscriptText: xb.UIText | null = null;
  private xrSourcesText: xb.UIText | null = null;
  private xrStartEndButton: xb.UIButton | null = null;
  private xrMuteButton: xb.UIButton | null = null;

  private pointerNormX = 0;
  private pointerNormY = 0;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private isXrMode = false;

  constructor(liveClient: LiveClient) {
    super();
    this.liveClient = liveClient;
    this.orb = new JarvisOrb();
    this.onPointerMoveBound = (e: PointerEvent) => {
      if (window.innerWidth > 0 && window.innerHeight > 0) {
        this.pointerNormX = (e.clientX / window.innerWidth) * 2 - 1;
        this.pointerNormY = (e.clientY / window.innerHeight) * 2 - 1;
      }
    };
  }

  init(): void {
    const scene = xb.core.scene;
    scene.background = new THREE.Color('#060910');
    scene.fog = new THREE.FogExp2('#060910', 0.16);

    // Configure tone mapping and procedural RoomEnvironment reflections
    const renderer = xb.core.renderer;
    if (renderer instanceof THREE.WebGLRenderer) {
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;
      const pmrem = new THREE.PMREMGenerator(renderer);
      this.envRenderTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
      scene.environment = this.envRenderTarget.texture;
      pmrem.dispose();
    }

    // Studio warm/cool 3-point lighting rig
    const hemi = new THREE.HemisphereLight(0xa6d8ff, 0x0b1220, 1.35);
    this.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(2.4, 3.6, 2.2);
    this.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.45);
    rimLight.position.set(-2.5, 1.8, -2.2);
    this.add(rimLight);

    // Position the central J.A.R.V.I.S. waveform orb
    this.orb.position.copy(DESKTOP_ORB_POS);
    this.add(this.orb);

    // Frame camera for crisp non-XR desktop presentation
    if (xb.core.camera) {
      xb.core.camera.position.set(0, 1.5, 0);
      xb.core.camera.lookAt(DESKTOP_ORB_POS);
    }

    // Build spatial UI card for immersive XR / Simulator sessions
    this.buildSpatialUi();

    window.addEventListener('pointermove', this.onPointerMoveBound, { passive: true });

    this.unsubscribeStore = this.liveClient.store.subscribe((snap) => {
      this.syncSpatialUi(snap);
    });
  }

  private buildSpatialUi(): void {
    this.xrStatusText = new xb.UIText({
      text: 'Status: Disconnected',
      style: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#38bdf8',
        textAlign: 'center',
      },
    });

    this.xrTranscriptText = new xb.UIText({
      text: 'Enable microphone to speak with J.A.R.V.I.S.',
      style: {
        width: '100%',
        height: 150,
        padding: 12,
        backgroundColor: '#0c1424',
        borderRadius: 12,
        fontSize: 14,
        lineHeight: 1.35,
        color: '#e2e8f0',
        whiteSpace: 'pre-line',
        verticalAlign: 'bottom',
        overflow: 'hidden',
      },
    });

    this.xrSourcesText = new xb.UIText({
      text: 'Search sources appear here when used.',
      style: {
        width: '100%',
        padding: 10,
        backgroundColor: '#0b1220',
        borderRadius: 10,
        fontSize: 13,
        lineHeight: 1.3,
        color: '#94a3b8',
        whiteSpace: 'pre-line',
      },
    });

    this.xrStartEndButton = new xb.UIButton({
      label: 'Enable Microphone & Start Session',
      icon: 'mic',
      style: { flexGrow: 1 },
      onClick: () => {
        const snap = this.liveClient.store.getSnapshot();
        if (snap.status === 'disconnected') {
          void this.liveClient.startSession();
        } else {
          this.liveClient.endSession();
        }
      },
    });

    this.xrMuteButton = new xb.UIButton({
      label: 'Mute Mic',
      icon: 'mic_off',
      disabled: true,
      style: { flexGrow: 1 },
      onClick: () => this.liveClient.toggleMute(),
    });

    const clearButton = new xb.UIButton({
      label: 'Clear',
      icon: 'delete',
      style: { flexGrow: 1 },
      onClick: () => this.liveClient.store.clearTranscript(),
    });

    const card = new xb.UICard({
      size: { width: 0.68, height: 'auto' },
      manipulation: true,
      edge: true,
      style: {
        flexDirection: 'column',
        gap: 12,
        padding: 18,
      },
      children: [
        new xb.UIText({
          text: 'J.A.R.V.I.S.',
          style: {
            fontSize: 28,
            fontWeight: 'bold',
            textAlign: 'center',
            color: '#f8fafc',
          },
        }),
        this.xrStatusText,
        this.xrTranscriptText,
        this.xrSourcesText,
        this.xrStartEndButton,
        new xb.UIPanel({
          style: { width: '100%', flexDirection: 'row', gap: 10 },
          children: [this.xrMuteButton, clearButton],
        }),
        new xb.UIExitButton(),
      ],
    });

    card.position.set(0.68, 1.42, -1.25);
    card.rotation.y = -0.26;
    card.visible = false;
    this.xrControlCard = card;
    this.add(card);
  }

  private syncSpatialUi(snap: JarvisStateSnapshot): void {
    if (!this.xrStatusText || !this.xrTranscriptText || !this.xrSourcesText) return;

    this.xrStatusText.text = `Status: ${snap.statusLabel}`;
    if (snap.status === 'thinking') {
      this.xrStatusText.style.color = '#f59e0b';
    } else if (snap.status === 'speaking' || snap.status === 'listening') {
      this.xrStatusText.style.color = '#38bdf8';
    } else {
      this.xrStatusText.style.color = '#94a3b8';
    }

    if (snap.error) {
      this.xrTranscriptText.text = `${snap.error.title}: ${snap.error.detail}`;
    } else if (snap.sessionError) {
      this.xrTranscriptText.text = snap.sessionError;
    } else if (snap.transcript.length === 0) {
      this.xrTranscriptText.text =
        snap.status === 'disconnected'
          ? 'Enable microphone to speak with J.A.R.V.I.S.'
          : 'Listening for your voice...';
    } else {
      const recent = snap.transcript.slice(-4);
      this.xrTranscriptText.text = recent
        .map((entry) => `${entry.role === 'user' ? 'You' : 'J.A.R.V.I.S.'}: ${entry.text}`)
        .join('\n\n');
    }

    if (snap.sources.length === 0) {
      this.xrSourcesText.text = 'Google Search grounding ready.';
    } else {
      const top = snap.sources.slice(0, 3);
      this.xrSourcesText.text =
        'Sources:\n' + top.map((s) => `• ${s.title} (${s.domain})`).join('\n');
    }

    if (this.xrStartEndButton) {
      const active = snap.status !== 'disconnected';
      this.xrStartEndButton.label = active
        ? 'End Session'
        : 'Enable Microphone & Start Session';
      this.xrStartEndButton.icon = active ? 'call_end' : 'mic';
    }

    if (this.xrMuteButton) {
      const canMute =
        snap.status !== 'disconnected' && snap.status !== 'requesting_mic';
      this.xrMuteButton.disabled = !canMute;
      this.xrMuteButton.label = snap.isMuted ? 'Unmute Mic' : 'Mute Mic';
      this.xrMuteButton.icon = snap.isMuted ? 'mic' : 'mic_off';
    }
  }

  onXRSessionStarted(): void {
    this.isXrMode = true;
    this.orb.position.copy(XR_ORB_POS);
    if (this.xrControlCard) {
      this.xrControlCard.visible = true;
    }
    this.liveClient.store.setXrActive(true);
  }

  onSimulatorStarted(): void {
    this.onXRSessionStarted();
  }

  onXRSessionEnded(): void {
    this.isXrMode = false;
    this.orb.position.copy(DESKTOP_ORB_POS);
    if (this.xrControlCard) {
      this.xrControlCard.visible = false;
    }
    if (xb.core.camera) {
      xb.core.camera.position.set(0, 1.5, 0);
      xb.core.camera.lookAt(DESKTOP_ORB_POS);
    }
    this.liveClient.store.setXrActive(false);
  }

  update(): void {
    const dt = xb.getDeltaTime() || 0.016;
    const snap = this.liveClient.store.getSnapshot();
    const levels = this.liveClient.getAudioLevels();
    this.orb.update(dt, snap.status, levels);

    // Keep desktop camera framed cleanly on the central orb with subtle parallax
    if (!this.isXrMode) {
      if (xb.core.camera) {
        xb.core.camera.position.set(0, 1.5, 0);
        xb.core.camera.lookAt(DESKTOP_CAMERA_LOOK);
      }
      const damp = 1 - Math.exp(-4.5 * Math.min(dt, 0.05));
      const targetRotY = this.pointerNormX * 0.18;
      const targetRotX = this.pointerNormY * 0.1;
      this.orb.rotation.y += (targetRotY - this.orb.rotation.y) * damp;
      this.orb.rotation.x += (targetRotX - this.orb.rotation.x) * damp;
    }
  }

  dispose(): void {
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.orb.dispose();
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
  }
}
