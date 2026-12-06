import test from 'node:test';
import assert from 'node:assert/strict';
import { JarvisStore, classifyMicError } from './stateMachine.ts';
import { ASSISTANT_STATE_LABELS } from './types.ts';

test('exact status labels match all 6 required states', () => {
  assert.equal(ASSISTANT_STATE_LABELS.disconnected, 'Disconnected');
  assert.equal(ASSISTANT_STATE_LABELS.requesting_mic, 'Requesting Mic Permission');
  assert.equal(ASSISTANT_STATE_LABELS.connecting, 'Connecting');
  assert.equal(ASSISTANT_STATE_LABELS.listening, 'Listening');
  assert.equal(ASSISTANT_STATE_LABELS.thinking, 'Thinking/Searching');
  assert.equal(ASSISTANT_STATE_LABELS.speaking, 'Speaking');
});

test('full session lifecycle transitions and barge-in interruption', () => {
  const store = new JarvisStore();
  assert.equal(store.getSnapshot().statusLabel, 'Disconnected');

  store.beginMicRequest();
  assert.equal(store.getSnapshot().statusLabel, 'Requesting Mic Permission');

  store.beginConnecting();
  assert.equal(store.getSnapshot().statusLabel, 'Connecting');

  store.setConnected('Charon (British)');
  assert.equal(store.getSnapshot().statusLabel, 'Listening');
  assert.equal(store.getSnapshot().voiceLabel, 'Charon (British)');

  store.appendUserTranscript('What is the weather in London?', 1000);
  store.handleThinkingOrSearching();
  assert.equal(store.getSnapshot().statusLabel, 'Thinking/Searching');
  assert.equal(store.getSnapshot().transcript[0].finalized, true);

  store.handleModelAudioStart();
  store.appendAssistantTranscript('It is currently twelve degrees ', 1100);
  store.appendAssistantTranscript('and overcast in London.', 1200);
  assert.equal(store.getSnapshot().statusLabel, 'Speaking');
  assert.equal(
    store.getSnapshot().transcript[1].text,
    'It is currently twelve degrees and overcast in London.',
  );

  // User interrupts J.A.R.V.I.S. mid-sentence (natural barge-in)
  store.handleBargeInInterruption();
  const afterInterrupt = store.getSnapshot();
  assert.equal(afterInterrupt.statusLabel, 'Listening');
  assert.equal(afterInterrupt.transcript[1].interrupted, true);
  assert.equal(afterInterrupt.transcript[1].finalized, true);

  // Mute and unmute during active session
  assert.equal(store.toggleMute(), true);
  assert.equal(store.getSnapshot().isMuted, true);
  assert.equal(store.toggleMute(), false);

  // Clear transcript
  store.clearTranscript();
  assert.equal(store.getSnapshot().transcript.length, 0);

  // End session
  store.endSession();
  assert.equal(store.getSnapshot().statusLabel, 'Disconnected');
  assert.equal(store.getSnapshot().isMuted, false);
});

test('grounding sources auto-open sources panel and deduplicate by URI', () => {
  const store = new JarvisStore();
  assert.equal(store.getSnapshot().sourcesOpen, false);

  store.addGroundingSources(
    [
      {
        uri: 'https://www.bbc.com/weather',
        title: 'BBC Weather',
        domain: 'bbc.com',
        timestamp: 2000,
        query: 'London weather',
      },
    ],
    ['London weather'],
  );

  let snap = store.getSnapshot();
  assert.equal(snap.sourcesOpen, true);
  assert.equal(snap.sources.length, 1);
  assert.deepEqual(snap.activeQueries, ['London weather']);

  store.addGroundingSources([
    {
      uri: 'https://www.bbc.com/weather',
      title: 'BBC Weather Updated',
      domain: 'bbc.com',
      timestamp: 3000,
    },
    {
      uri: 'https://metoffice.gov.uk/forecast',
      title: 'Met Office',
      domain: 'metoffice.gov.uk',
      timestamp: 4000,
    },
  ]);

  snap = store.getSnapshot();
  assert.equal(snap.sources.length, 2);
  assert.equal(snap.sources[0].domain, 'metoffice.gov.uk');
});

test('classifyMicError handles permission denied, missing device, and insecure context', () => {
  const denied = classifyMicError({ name: 'NotAllowedError', message: 'Permission dismissed' });
  assert.equal(denied.code, 'permission_denied');
  assert.match(denied.title, /Permission Denied/i);

  const missing = classifyMicError({ name: 'NotFoundError' });
  assert.equal(missing.code, 'no_microphone');

  const insecure = classifyMicError(null, false, true);
  assert.equal(insecure.code, 'insecure_context');

  const unsupported = classifyMicError(null, true, false);
  assert.equal(unsupported.code, 'unsupported');
});
