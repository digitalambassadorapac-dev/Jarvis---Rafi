import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToFloat32,
  computeRmsAndBands,
  downsampleFloat32ToInt16Pcm,
  int16ToBase64,
} from './audioCodec.ts';

test('downsampleFloat32ToInt16Pcm resamples 48kHz to 16kHz cleanly', () => {
  const input = new Float32Array(480);
  for (let i = 0; i < input.length; i++) {
    input[i] = 0.5;
  }
  const pcm = downsampleFloat32ToInt16Pcm(input, 48000, 16000);
  assert.equal(pcm.length, 160);
  assert.ok(Math.abs(pcm[0] - 16384) <= 2);
});

test('int16ToBase64 and base64ToFloat32 roundtrip accurately', () => {
  const pcm = new Int16Array([0, 16384, -16384, 32767, -32768]);
  const b64 = int16ToBase64(pcm);
  const floats = base64ToFloat32(b64);

  assert.equal(floats.length, pcm.length);
  assert.equal(floats[0], 0);
  assert.ok(Math.abs(floats[1] - 0.5) < 0.001);
  assert.ok(Math.abs(floats[2] + 0.5) < 0.001);
  assert.ok(Math.abs(floats[3] - 1) < 0.001);
  assert.equal(floats[4], -1);
});

test('computeRmsAndBands returns silence for zeros and bounded energy for tones', () => {
  const silent = computeRmsAndBands(new Float32Array(128), 16);
  assert.equal(silent.rms, 0);
  assert.equal(silent.bands.length, 16);
  assert.ok(silent.bands.every((b) => b === 0));

  const tone = new Float32Array(128);
  for (let i = 0; i < tone.length; i++) {
    tone[i] = Math.sin((i / 128) * Math.PI * 8) * 0.4;
  }
  const active = computeRmsAndBands(tone, 16);
  assert.ok(active.rms > 0.3 && active.rms <= 1);
  assert.ok(active.bands.every((b) => b >= 0 && b <= 1));
});
