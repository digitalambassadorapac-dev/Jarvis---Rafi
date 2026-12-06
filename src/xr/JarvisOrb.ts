import * as THREE from 'three';
import type { AssistantState, AudioLevels } from '../core/types.ts';

const BAR_COUNT = 32;
const TICK_COUNT = 48;

const STATE_PALETTES: Record<
  AssistantState,
  { coreA: THREE.Color; coreB: THREE.Color; accent: THREE.Color; speed: number }
> = {
  disconnected: {
    coreA: new THREE.Color('#0f3354'),
    coreB: new THREE.Color('#348ac7'),
    accent: new THREE.Color('#64c4f5'),
    speed: 0.42,
  },
  requesting_mic: {
    coreA: new THREE.Color('#134066'),
    coreB: new THREE.Color('#38bdf8'),
    accent: new THREE.Color('#7dd3fc'),
    speed: 0.9,
  },
  connecting: {
    coreA: new THREE.Color('#164e7a'),
    coreB: new THREE.Color('#38bdf8'),
    accent: new THREE.Color('#93c5fd'),
    speed: 1.4,
  },
  listening: {
    coreA: new THREE.Color('#094a6e'),
    coreB: new THREE.Color('#38bdf8'),
    accent: new THREE.Color('#67e8f9'),
    speed: 0.85,
  },
  thinking: {
    coreA: new THREE.Color('#6b3808'),
    coreB: new THREE.Color('#f59e0b'),
    accent: new THREE.Color('#fcd34d'),
    speed: 1.85,
  },
  speaking: {
    coreA: new THREE.Color('#0f5c82'),
    coreB: new THREE.Color('#38bdf8'),
    accent: new THREE.Color('#fbbf24'),
    speed: 1.2,
  },
};

// Pre-allocated scratch math helpers (zero GC inside frame loop)
const _dummy = new THREE.Object3D();
const _colorTmp = new THREE.Color();

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      4,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.42)');
    grad.addColorStop(0.35, 'rgba(30, 110, 175, 0.16)');
    grad.addColorStop(0.7, 'rgba(12, 32, 58, 0.04)');
    grad.addColorStop(1, 'rgba(6, 9, 16, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Composite 8-part 3D holographic acoustic waveform core for J.A.R.V.I.S.
 * Reacts smoothly to both user microphone input and AI voice output.
 */
export class JarvisOrb extends THREE.Group {
  private coreMaterial: THREE.ShaderMaterial;
  private fresnelMaterial: THREE.ShaderMaterial;
  private barMaterial: THREE.MeshStandardMaterial;
  private barMesh: THREE.InstancedMesh;
  private primaryGimbal: THREE.Group;
  private secondaryGimbal: THREE.Group;
  private reticleRing: THREE.Group;
  private orbitalNodesGroup: THREE.Group;
  private floorGlowMaterial: THREE.MeshBasicMaterial;
  private floorGlowTexture: THREE.CanvasTexture;

  private elapsed = 0;
  private smoothedInput = 0;
  private smoothedOutput = 0;
  private smoothedSpeed = 0.35;
  private smoothedBands = new Float32Array(BAR_COUNT);
  private currentColorA = STATE_PALETTES.disconnected.coreA.clone();
  private currentColorB = STATE_PALETTES.disconnected.coreB.clone();
  private currentAccent = STATE_PALETTES.disconnected.accent.clone();

  private disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    super();
    this.name = 'JarvisWaveformOrb';

    // 1. Inner Organic Displaced Acoustic Energy Core (GLSL ShaderMaterial)
    const coreGeo = new THREE.IcosahedronGeometry(0.165, 5);
    this.coreMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uVoiceMix: { value: 0 },
        uColorA: { value: this.currentColorA.clone() },
        uColorB: { value: this.currentColorB.clone() },
        uAccent: { value: this.currentAccent.clone() },
      },
      vertexShader: `
        uniform float uTime;
        uniform float uEnergy;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        varying float vWave;

        void main() {
          vec3 n = normalize(position);
          float w1 = sin(n.x * 6.0 + uTime * 2.1) * cos(n.y * 5.0 - uTime * 1.7);
          float w2 = sin(n.z * 8.0 + uTime * 3.1) * 0.5;
          float harmonic = (w1 + w2) * (0.008 + uEnergy * 0.042);
          vec3 displaced = position + n * harmonic;

          vWave = harmonic * 18.0;
          vNormal = normalize(normalMatrix * normal);
          vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
          vWorldPos = worldPos.xyz;
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform vec3 uAccent;
        uniform float uEnergy;
        uniform float uVoiceMix;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        varying float vWave;

        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float ndotv = clamp(dot(normalize(vNormal), viewDir), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, 2.4);

          float ridge = smoothstep(-0.35, 0.75, vWave);
          vec3 base = mix(uColorA, uColorB, 0.35 + ridge * 0.55);
          vec3 rim = mix(uColorB, uAccent, 0.45 + uVoiceMix * 0.45);
          vec3 finalColor = base + rim * (fresnel * (1.15 + uEnergy * 0.9)) + uAccent * (ridge * uEnergy * 0.35);

          gl_FragColor = vec4(finalColor, 0.96);
        }
      `,
      transparent: true,
    });
    const coreMesh = new THREE.Mesh(coreGeo, this.coreMaterial);
    this.add(coreMesh);
    this.disposables.push(coreGeo, this.coreMaterial);

    // 2. Translucent Fresnel Plasma Containment Shell
    const shellGeo = new THREE.SphereGeometry(0.215, 40, 28);
    this.fresnelMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uEnergy: { value: 0 },
        uColor: { value: this.currentAccent.clone() },
      },
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uEnergy;
        uniform vec3 uColor;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float rim = pow(1.0 - clamp(dot(normalize(vNormal), viewDir), 0.0, 1.0), 3.4);
          float shimmer = 0.85 + 0.15 * sin(vWorldPos.y * 42.0 - uTime * 3.5);
          float alpha = rim * shimmer * (0.28 + uEnergy * 0.42);
          gl_FragColor = vec4(uColor * (1.15 + uEnergy * 0.5), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const shellMesh = new THREE.Mesh(shellGeo, this.fresnelMaterial);
    shellMesh.renderOrder = 2;
    this.add(shellMesh);
    this.disposables.push(shellGeo, this.fresnelMaterial);

    // 3. 32-Bar Radial Acoustic Waveform Ring (InstancedMesh)
    const barGeo = new THREE.BoxGeometry(0.0085, 0.042, 0.0085);
    this.barMaterial = new THREE.MeshStandardMaterial({
      color: 0xe6f4ff,
      emissive: new THREE.Color('#38bdf8'),
      emissiveIntensity: 0.75,
      metalness: 0.55,
      roughness: 0.25,
    });
    this.barMesh = new THREE.InstancedMesh(barGeo, this.barMaterial, BAR_COUNT);
    this.barMesh.frustumCulled = false;
    this.add(this.barMesh);
    this.disposables.push(barGeo, this.barMaterial);

    // 4. Primary Machined Dark-Titanium Gimbal Ring with Calibration Notches
    this.primaryGimbal = new THREE.Group();
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x263242,
      metalness: 0.92,
      roughness: 0.22,
    });
    const primaryTorusGeo = new THREE.TorusGeometry(0.285, 0.0075, 16, 84);
    const primaryTorus = new THREE.Mesh(primaryTorusGeo, titaniumMat);
    this.primaryGimbal.add(primaryTorus);

    const notchGeo = new THREE.BoxGeometry(0.018, 0.022, 0.014);
    const notchAccentMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: new THREE.Color('#1d8cd8'),
      emissiveIntensity: 0.55,
      metalness: 0.45,
      roughness: 0.35,
    });
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const notch = new THREE.Mesh(notchGeo, notchAccentMat);
      notch.position.set(Math.cos(angle) * 0.285, Math.sin(angle) * 0.285, 0);
      notch.rotation.z = angle;
      this.primaryGimbal.add(notch);
    }
    this.add(this.primaryGimbal);
    this.disposables.push(primaryTorusGeo, titaniumMat, notchGeo, notchAccentMat);

    // 5. Secondary Counter-Rotating Warm-Gold Precision Gyro Ring
    this.secondaryGimbal = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd99b38,
      metalness: 0.88,
      roughness: 0.26,
    });
    const secondaryTorusGeo = new THREE.TorusGeometry(0.328, 0.0045, 14, 96);
    const secondaryTorus = new THREE.Mesh(secondaryTorusGeo, goldMat);
    this.secondaryGimbal.add(secondaryTorus);

    const arcSegmentGeo = new THREE.TorusGeometry(0.344, 0.003, 10, 40, Math.PI * 0.42);
    const arcA = new THREE.Mesh(arcSegmentGeo, goldMat);
    const arcB = new THREE.Mesh(arcSegmentGeo, goldMat);
    arcB.rotation.z = Math.PI;
    this.secondaryGimbal.add(arcA, arcB);
    this.secondaryGimbal.rotation.set(0.45, 0.3, 0);
    this.add(this.secondaryGimbal);
    this.disposables.push(secondaryTorusGeo, arcSegmentGeo, goldMat);

    // 6. Outer Calibrated Aerospace Reticle Tick Ring (InstancedMesh of 48 micro-ticks)
    this.reticleRing = new THREE.Group();
    const tickGeo = new THREE.BoxGeometry(0.0025, 0.015, 0.0025);
    const tickMat = new THREE.MeshStandardMaterial({
      color: 0x7da4c8,
      emissive: new THREE.Color('#275c85'),
      emissiveIntensity: 0.35,
      metalness: 0.7,
      roughness: 0.4,
      transparent: true,
      opacity: 0.75,
    });
    const tickInst = new THREE.InstancedMesh(tickGeo, tickMat, TICK_COUNT);
    for (let i = 0; i < TICK_COUNT; i++) {
      const a = (i / TICK_COUNT) * Math.PI * 2;
      const major = i % 6 === 0;
      const radius = 0.388;
      _dummy.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      _dummy.rotation.set(0, 0, a - Math.PI / 2);
      _dummy.scale.set(major ? 1.5 : 0.8, major ? 1.65 : 0.85, 1);
      _dummy.updateMatrix();
      tickInst.setMatrixAt(i, _dummy.matrix);
    }
    tickInst.instanceMatrix.needsUpdate = true;
    tickInst.computeBoundingSphere();
    this.reticleRing.add(tickInst);
    this.add(this.reticleRing);
    this.disposables.push(tickGeo, tickMat);

    // 7. Three Orbital Faceted Telemetry Nodes
    this.orbitalNodesGroup = new THREE.Group();
    const nodeGeo = new THREE.OctahedronGeometry(0.013, 0);
    const nodeMat = new THREE.MeshStandardMaterial({
      color: 0xe2f3ff,
      emissive: new THREE.Color('#38bdf8'),
      emissiveIntensity: 0.8,
      metalness: 0.35,
      roughness: 0.18,
    });
    for (let i = 0; i < 3; i++) {
      const node = new THREE.Mesh(nodeGeo, nodeMat);
      node.userData.orbitPhase = (i / 3) * Math.PI * 2;
      node.userData.orbitTilt = (i - 1) * 0.42;
      this.orbitalNodesGroup.add(node);
    }
    this.add(this.orbitalNodesGroup);
    this.disposables.push(nodeGeo, nodeMat);

    // 8. Grounded Subtle Spatial Reflection Halo Below Orb
    this.floorGlowTexture = createRadialGlowTexture();
    const glowGeo = new THREE.PlaneGeometry(0.95, 0.95);
    this.floorGlowMaterial = new THREE.MeshBasicMaterial({
      map: this.floorGlowTexture,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const floorGlow = new THREE.Mesh(glowGeo, this.floorGlowMaterial);
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.y = -0.44;
    this.add(floorGlow);
    this.disposables.push(glowGeo, this.floorGlowMaterial, this.floorGlowTexture);

    this.updateWaveformBars(0);
  }

  update(dt: number, state: AssistantState, levels: AudioLevels): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.elapsed += safeDt;

    const palette = STATE_PALETTES[state];
    const colorDamp = 1 - Math.exp(-5.5 * safeDt);
    this.currentColorA.lerp(palette.coreA, colorDamp);
    this.currentColorB.lerp(palette.coreB, colorDamp);
    this.currentAccent.lerp(palette.accent, colorDamp);

    const energyDamp = 1 - Math.exp(-12 * safeDt);
    this.smoothedInput += (levels.inputRms - this.smoothedInput) * energyDamp;
    this.smoothedOutput += (levels.outputRms - this.smoothedOutput) * energyDamp;
    this.smoothedSpeed += (palette.speed - this.smoothedSpeed) * (1 - Math.exp(-4 * safeDt));

    const syntheticBreath =
      state === 'thinking'
        ? 0.24 + Math.sin(this.elapsed * 4.4) * 0.14
        : state === 'connecting' || state === 'requesting_mic'
          ? 0.16 + Math.sin(this.elapsed * 3.2) * 0.08
          : 0.05 + Math.sin(this.elapsed * 1.4) * 0.03;

    const combinedEnergy = Math.min(
      1,
      Math.max(this.smoothedInput * 1.15, this.smoothedOutput * 1.25, syntheticBreath),
    );
    const voiceMix =
      this.smoothedOutput > this.smoothedInput + 0.02 || state === 'speaking' ? 1 : 0;

    // Update core & Fresnel uniforms
    this.coreMaterial.uniforms.uTime.value = this.elapsed;
    this.coreMaterial.uniforms.uEnergy.value = combinedEnergy;
    this.coreMaterial.uniforms.uVoiceMix.value = voiceMix;
    (this.coreMaterial.uniforms.uColorA.value as THREE.Color).copy(this.currentColorA);
    (this.coreMaterial.uniforms.uColorB.value as THREE.Color).copy(this.currentColorB);
    (this.coreMaterial.uniforms.uAccent.value as THREE.Color).copy(this.currentAccent);

    this.fresnelMaterial.uniforms.uTime.value = this.elapsed;
    this.fresnelMaterial.uniforms.uEnergy.value = combinedEnergy;
    (this.fresnelMaterial.uniforms.uColor.value as THREE.Color).copy(this.currentAccent);

    // Update radial 32-band harmonic equalizer bars
    const activeBands =
      state === 'speaking' || this.smoothedOutput > this.smoothedInput
        ? levels.outputBands
        : levels.inputBands;

    const barDamp = 1 - Math.exp(-15 * safeDt);
    for (let i = 0; i < BAR_COUNT; i++) {
      const idleWave =
        state === 'thinking'
          ? 0.22 + 0.18 * Math.sin(this.elapsed * 5.2 + i * 0.45)
          : state === 'connecting' || state === 'requesting_mic'
            ? 0.15 + 0.12 * Math.sin(this.elapsed * 3.8 + i * 0.35)
            : 0.06 + 0.04 * Math.sin(this.elapsed * 1.8 + i * 0.25);

      const sample = activeBands[i] ?? 0;
      const target = Math.min(1, Math.max(sample, idleWave));
      this.smoothedBands[i] += (target - this.smoothedBands[i]) * barDamp;
    }

    this.barMaterial.emissive.copy(this.currentAccent);
    this.barMaterial.emissiveIntensity = 0.55 + combinedEnergy * 0.95;
    this.updateWaveformBars(combinedEnergy);

    // Smooth gimbal & reticle kinematics
    const spin = this.smoothedSpeed + combinedEnergy * 0.7;
    this.primaryGimbal.rotation.z += safeDt * 0.22 * spin;
    this.primaryGimbal.rotation.y = Math.sin(this.elapsed * 0.42) * 0.28;
    this.primaryGimbal.rotation.x = Math.cos(this.elapsed * 0.35) * 0.18;

    this.secondaryGimbal.rotation.z -= safeDt * 0.38 * spin;
    this.secondaryGimbal.rotation.x += safeDt * 0.18 * spin;

    this.reticleRing.rotation.z -= safeDt * 0.09 * spin;

    // Update orbital nodes
    const orbitRadius = 0.37 + combinedEnergy * 0.04;
    for (let i = 0; i < this.orbitalNodesGroup.children.length; i++) {
      const node = this.orbitalNodesGroup.children[i];
      const phase = (node.userData.orbitPhase as number) + this.elapsed * (0.65 * spin);
      const tilt = node.userData.orbitTilt as number;
      node.position.set(
        Math.cos(phase) * orbitRadius,
        Math.sin(phase) * orbitRadius * Math.cos(tilt),
        Math.sin(phase) * orbitRadius * Math.sin(tilt),
      );
      node.rotation.y = this.elapsed * 1.5;
      node.rotation.x = this.elapsed * 0.9;
    }

    // Subtle harmonic hover scale and ground glow intensity
    const targetScale = 1 + combinedEnergy * 0.055;
    this.scale.setScalar(
      THREE.MathUtils.damp(this.scale.x, targetScale, 8, safeDt),
    );
    this.floorGlowMaterial.opacity = 0.35 + combinedEnergy * 0.38;
    _colorTmp.copy(this.currentAccent);
    this.floorGlowMaterial.color.copy(_colorTmp);
  }

  private updateWaveformBars(energy: number): void {
    const baseRadius = 0.244 + energy * 0.012;
    for (let i = 0; i < BAR_COUNT; i++) {
      const angle = (i / BAR_COUNT) * Math.PI * 2;
      const amp = this.smoothedBands[i];
      const barScaleY = 0.45 + amp * 2.1;
      const radialOffset = baseRadius + (barScaleY * 0.042) * 0.38;

      _dummy.position.set(
        Math.cos(angle) * radialOffset,
        Math.sin(angle) * radialOffset,
        0,
      );
      _dummy.rotation.set(0, 0, angle - Math.PI / 2);
      _dummy.scale.set(1, barScaleY, 1 + amp * 0.5);
      _dummy.updateMatrix();
      this.barMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.barMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables = [];
  }
}
