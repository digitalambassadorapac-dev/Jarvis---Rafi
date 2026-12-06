export const TARGET_INPUT_SAMPLE_RATE = 16000;
export const OUTPUT_SAMPLE_RATE = 24000;

/**
 * Downsamples (or copies) a mono Float32 PCM buffer from inputSampleRate to
 * targetSampleRate and converts it to signed 16-bit little-endian PCM.
 */
export function downsampleFloat32ToInt16Pcm(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = TARGET_INPUT_SAMPLE_RATE,
): Int16Array {
  if (input.length === 0) {
    return new Int16Array(0);
  }

  if (
    !Number.isFinite(inputSampleRate) ||
    inputSampleRate <= 0 ||
    Math.round(inputSampleRate) === targetSampleRate
  ) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);

  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < outputLength) {
    const nextOffsetBuffer = Math.min(
      input.length,
      Math.round((offsetResult + 1) * ratio),
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] =
      clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

/**
 * Encodes an Int16Array (little-endian) to Base64 without blowing the call stack.
 */
export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decodes Base64 raw 16-bit little-endian PCM bytes into normalized Float32 samples [-1, 1].
 */
export function base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  if (!base64) return new Float32Array(new ArrayBuffer(0));
  const binary = atob(base64);
  const byteLength = binary.length - (binary.length % 2);
  const sampleCount = byteLength / 2;
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  for (let i = 0; i < byteLength; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const floats = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i++) {
    floats[i] = view.getInt16(i * 2, true) / 32768;
  }
  return floats;
}

/**
 * Computes normalized RMS loudness and evenly spaced spectral/envelope bands
 * in [0, 1] for driving the 3D waveform orb.
 */
export function computeRmsAndBands(
  samples: Float32Array,
  bandCount: number = 32,
): { rms: number; bands: number[] } {
  const bands = new Array<number>(bandCount).fill(0);
  if (samples.length === 0 || bandCount <= 0) {
    return { rms: 0, bands };
  }

  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  const rms = Math.min(1, Math.sqrt(sumSq / samples.length) * 3.2);

  const sliceSize = Math.max(1, Math.floor(samples.length / bandCount));
  for (let b = 0; b < bandCount; b++) {
    const start = b * sliceSize;
    const end = Math.min(samples.length, start + sliceSize);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const mag = Math.abs(samples[i]);
      if (mag > peak) peak = mag;
    }
    bands[b] = Math.min(1, peak * 2.6);
  }

  return { rms, bands };
}
