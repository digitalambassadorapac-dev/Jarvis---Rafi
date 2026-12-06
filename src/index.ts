import * as THREE from 'three';
import * as xb from 'xrblocks';
import { JarvisStore } from './core/stateMachine.ts';
import { LiveClient } from './services/LiveClient.ts';
import { HudController } from './ui/HudController.ts';
import { JarvisScene } from './xr/JarvisScene.ts';

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function startSoftwareRenderPacer(renderer: THREE.WebGLRenderer): () => void {
  let stopped = false;
  let timerId = 0;
  let lastTick = performance.now();

  const afterDraw = (cb: () => void) => {
    if (stopped) return;
    const gl = renderer.getContext() as WebGL2RenderingContext | null;
    if (gl && typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (stopped) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (status === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(cb, 65);
        }
      };
      timerId = window.setTimeout(poll, 8);
    } else {
      timerId = window.setTimeout(cb, 80);
    }
  };

  const step = () => {
    if (stopped) return;
    const now = performance.now();
    const dtMs = Math.min(Math.max(now - lastTick, 16), 50);
    lastTick = now;

    // xb.core.stepFrame advances scripts, updates matrices, and renders once.
    if (xb.core.isPaused) {
      xb.core.stepFrame(dtMs);
    } else {
      renderer.render(xb.core.scene, xb.core.camera);
    }
    afterDraw(step);
  };

  xb.core.pause();
  step();

  return () => {
    stopped = true;
    window.clearTimeout(timerId);
    if (xb.core.isPaused) {
      xb.core.resume();
    }
  };
}

async function bootstrap(): Promise<void> {
  const stageEl = document.getElementById('xr-stage');
  const hudRootEl = document.getElementById('hud-root');
  if (!stageEl || !hudRootEl) {
    throw new Error('Missing #xr-stage or #hud-root mount containers.');
  }

  const store = new JarvisStore();
  const liveClient = new LiveClient(store);

  // Hydrate resolved British male voice label asynchronously
  fetch('/api/voice-info')
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { displayName?: string } | null) => {
      if (data?.displayName && store.getSnapshot().status === 'disconnected') {
        const prevStatus = store.getSnapshot().status;
        store.setConnected(data.displayName);
        if (prevStatus === 'disconnected') {
          store.endSession();
        }
      }
    })
    .catch(() => {
      // Non-blocking metadata lookup
    });

  let stopPacer: (() => void) | null = null;

  const enterXrMode = async () => {
    stopPacer?.();
    stopPacer = null;
    try {
      xb.core.options.enableSimulator = true;
      await xb.core.startSimulator();
    } catch (err) {
      console.warn('[J.A.R.V.I.S.] Could not start XR simulator:', err);
    }
  };

  const hud = new HudController(hudRootEl, liveClient, () => {
    void enterXrMode();
  });

  const isSoftwareGl = detectSoftwareWebGL();
  const canvas = document.createElement('canvas');
  canvas.setAttribute('data-testid', 'jarvis-orb-canvas');
  stageEl.appendChild(canvas);

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
  });

  const options = new xb.Options();
  options.canvas = canvas;
  options.antialias = !isSoftwareGl;
  options.enableSimulator = false;
  options.xrButton.enabled = false;
  options.xrButton.alwaysAutostartSimulator = false;
  options.xrButton.showEnterSimulatorButton = false;
  options.setAppTitle('J.A.R.V.I.S.');
  options.setAppDescription(
    'Real-time voice AI assistant powered by Gemini Live with Google Search grounding.',
  );

  const jarvisScene = new JarvisScene(liveClient);
  xb.add(jarvisScene);
  await xb.init(options);

  const renderer = xb.core.renderer;
  const syncViewport = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (xb.core.camera instanceof THREE.PerspectiveCamera && h > 0) {
      xb.core.camera.aspect = w / h;
      xb.core.camera.updateProjectionMatrix();
    }
    if (renderer instanceof THREE.WebGLRenderer) {
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      // Immediately repaint after resize clears the WebGL drawing buffer.
      if (!renderer.xr.isPresenting) {
        renderer.render(xb.core.scene, xb.core.camera);
      }
    }
  };
  syncViewport();
  window.addEventListener('resize', syncViewport);

  if (renderer instanceof THREE.WebGLRenderer && isSoftwareGl) {
    stopPacer = startSoftwareRenderPacer(renderer);
  }

  window.addEventListener('beforeunload', () => {
    window.removeEventListener('resize', syncViewport);
    stopPacer?.();
    liveClient.dispose();
    hud.dispose();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  void bootstrap();
});
