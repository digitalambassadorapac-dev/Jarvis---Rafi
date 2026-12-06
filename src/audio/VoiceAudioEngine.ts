import {
  OUTPUT_SAMPLE_RATE,
  TARGET_INPUT_SAMPLE_RATE,
  base64ToFloat32,
  computeRmsAndBands,
  downsampleFloat32ToInt16Pcm,
  int16ToBase64,
} from '../core/audioCodec.ts';
import type { AudioLevels } from '../core/types.ts';

const BAND_COUNT = 32;
const SPEECH_ACTIVE_RMS = 0.14;
const SILENCE_THINKING_MS = 850;

export interface VoiceAudioCallbacks {
  onAudioChunk: (base64Pcm16k: string) => void;
  onUserSpeechEnded: () => void;
  onPlaybackStart: () => void;
  onPlaybackDrained: () => void;
}

export class VoiceAudioEngine {
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGainNode: GainNode | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private outputFreqData: Uint8Array<ArrayBuffer> | null = null;

  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private isPlayingOutput = false;
  private isMuted = false;

  private inputRms = 0;
  private outputRms = 0;
  private inputBands = new Array<number>(BAND_COUNT).fill(0);
  private outputBands = new Array<number>(BAND_COUNT).fill(0);

  private userWasSpeaking = false;
  private lastUserSpeechAt = 0;
  private callbacks: VoiceAudioCallbacks;

  constructor(callbacks: VoiceAudioCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Explicitly requests microphone permission via getUserMedia. Throws native
   * DOMException if denied or unavailable so caller can render clear errors.
   */
  async requestMicrophone(): Promise<MediaStream> {
    if (!window.isSecureContext) {
      const err = new Error('Insecure context');
      err.name = 'SecurityError';
      throw err;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const err = new Error('MediaDevices API unavailable');
      err.name = 'UnsupportedError';
      throw err;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: false,
    });

    this.mediaStream = stream;
    return stream;
  }

  /**
   * Starts 16kHz PCM microphone capture and initializes 24kHz PCM playback context.
   */
  async startCaptureAndPlayback(): Promise<void> {
    if (!this.mediaStream) {
      throw new Error('Microphone stream not initialized');
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    this.inputCtx = new AudioCtx({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }

    this.outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }

    this.outputAnalyser = this.outputCtx.createAnalyser();
    this.outputAnalyser.fftSize = 256;
    this.outputAnalyser.smoothingTimeConstant = 0.65;
    this.outputAnalyser.connect(this.outputCtx.destination);
    this.outputFreqData = new Uint8Array(new ArrayBuffer(this.outputAnalyser.frequencyBinCount));

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.mediaStream);
    this.processorNode = this.inputCtx.createScriptProcessor(2048, 1, 1);
    this.muteGainNode = this.inputCtx.createGain();
    this.muteGainNode.gain.value = 0;

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.muteGainNode);
    this.muteGainNode.connect(this.inputCtx.destination);

    this.nextStartTime = this.outputCtx.currentTime;
    this.userWasSpeaking = false;
    this.lastUserSpeechAt = 0;

    const actualInputRate = this.inputCtx.sampleRate;

    this.processorNode.onaudioprocess = (event) => {
      if (this.isMuted) {
        this.inputRms *= 0.7;
        for (let i = 0; i < BAND_COUNT; i++) this.inputBands[i] *= 0.7;
        return;
      }

      const rawChannel = event.inputBuffer.getChannelData(0);
      const { rms, bands } = computeRmsAndBands(rawChannel, BAND_COUNT);

      this.inputRms = this.inputRms * 0.45 + rms * 0.55;
      for (let i = 0; i < BAND_COUNT; i++) {
        this.inputBands[i] = this.inputBands[i] * 0.45 + bands[i] * 0.55;
      }

      const now = performance.now();
      if (rms >= SPEECH_ACTIVE_RMS && !this.isPlayingOutput) {
        this.userWasSpeaking = true;
        this.lastUserSpeechAt = now;
      } else if (
        this.userWasSpeaking &&
        !this.isPlayingOutput &&
        now - this.lastUserSpeechAt >= SILENCE_THINKING_MS
      ) {
        this.userWasSpeaking = false;
        this.callbacks.onUserSpeechEnded();
      }

      const pcm16 = downsampleFloat32ToInt16Pcm(
        rawChannel,
        actualInputRate,
        TARGET_INPUT_SAMPLE_RATE,
      );
      if (pcm16.length > 0) {
        this.callbacks.onAudioChunk(int16ToBase64(pcm16));
      }
    };
  }

  /**
   * Schedules a 24kHz base64 PCM audio chunk seamlessly without gaps or overlaps.
   */
  enqueueOutputAudio(base64Pcm24k: string): void {
    if (!this.outputCtx || !this.outputAnalyser) return;
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }

    const floats = base64ToFloat32(base64Pcm24k);
    if (floats.length === 0) return;

    const audioBuffer = this.outputCtx.createBuffer(1, floats.length, OUTPUT_SAMPLE_RATE);
    audioBuffer.copyToChannel(floats, 0);

    const source = this.outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputAnalyser);

    const now = this.outputCtx.currentTime;
    if (this.nextStartTime < now + 0.015) {
      this.nextStartTime = now + 0.025;
    }

    const startTime = this.nextStartTime;
    this.nextStartTime += audioBuffer.duration;

    if (!this.isPlayingOutput) {
      this.isPlayingOutput = true;
      this.userWasSpeaking = false;
      this.callbacks.onPlaybackStart();
    }

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.isPlayingOutput) {
        this.isPlayingOutput = false;
        this.callbacks.onPlaybackDrained();
      }
    };

    source.start(startTime);
  }

  /**
   * Immediately halts all queued/playing J.A.R.V.I.S. speech on barge-in interruption.
   */
  interruptPlayback(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    }
    this.isPlayingOutput = false;
    this.outputRms = 0;
    this.outputBands.fill(0);
  }

  setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.mediaStream) {
      for (const track of this.mediaStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (muted) {
      this.userWasSpeaking = false;
    }
  }

  /**
   * Samples live input + output audio envelope & 32 spectral bands for the 3D orb.
   */
  getLevels(): AudioLevels {
    if (this.outputAnalyser && this.outputFreqData && this.isPlayingOutput) {
      this.outputAnalyser.getByteFrequencyData(this.outputFreqData);
      const usableBins = Math.min(this.outputFreqData.length, 64);
      let sum = 0;
      for (let i = 0; i < BAND_COUNT; i++) {
        const binIdx = Math.min(
          usableBins - 1,
          Math.floor((i / BAND_COUNT) * usableBins),
        );
        const val = this.outputFreqData[binIdx] / 255;
        this.outputBands[i] = this.outputBands[i] * 0.4 + val * 0.6;
        sum += val * val;
      }
      const rms = Math.min(1, Math.sqrt(sum / BAND_COUNT) * 1.45);
      this.outputRms = this.outputRms * 0.4 + rms * 0.6;
    } else {
      this.outputRms *= 0.84;
      for (let i = 0; i < BAND_COUNT; i++) {
        this.outputBands[i] *= 0.84;
      }
    }

    if (!this.processorNode) {
      this.inputRms *= 0.84;
      for (let i = 0; i < BAND_COUNT; i++) {
        this.inputBands[i] *= 0.84;
      }
    }

    return {
      inputRms: this.inputRms,
      outputRms: this.outputRms,
      inputBands: this.inputBands,
      outputBands: this.outputBands,
    };
  }

  /**
   * Releases all microphone tracks, Web Audio nodes, and AudioContexts cleanly.
   */
  stopAll(): void {
    this.interruptPlayback();

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      try {
        this.processorNode.disconnect();
      } catch {
        // Ignore
      }
      this.processorNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }

    if (this.muteGainNode) {
      try {
        this.muteGainNode.disconnect();
      } catch {
        // Ignore
      }
      this.muteGainNode = null;
    }

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }

    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }

    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }

    this.outputAnalyser = null;
    this.outputFreqData = null;
    this.isMuted = false;
    this.userWasSpeaking = false;
    this.inputRms = 0;
    this.outputRms = 0;
    this.inputBands.fill(0);
    this.outputBands.fill(0);
  }
}
