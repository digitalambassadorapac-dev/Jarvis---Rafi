import test from 'node:test';
import assert from 'node:assert/strict';
import { extractGroundingSources } from './grounding.ts';
import { FALLBACK_VOICE, selectBritishMaleVoice } from './voiceSelector.ts';

test('extractGroundingSources parses valid links, strips www, deduplicates, and rejects unsafe protocols', () => {
  const result = extractGroundingSources(
    {
      webSearchQueries: ['FTSE 100 today', ''],
      groundingChunks: [
        { web: { uri: 'https://www.ft.com/markets', title: 'Financial Times Markets' } },
        { web: { uri: 'https://www.ft.com/markets', title: 'Duplicate FT' } },
        { web: { uri: 'javascript:alert(1)', title: 'Bad Link' } },
        { web: { uri: 'https://reuters.com/world/uk' } },
      ],
    },
    5000,
  );

  assert.deepEqual(result.queries, ['FTSE 100 today']);
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].domain, 'ft.com');
  assert.equal(result.sources[0].title, 'Financial Times Markets');
  assert.equal(result.sources[0].query, 'FTSE 100 today');
  assert.equal(result.sources[1].domain, 'reuters.com');
  assert.equal(result.sources[1].title, 'reuters.com');
});

test('selectBritishMaleVoice prioritizes calm British male voices and falls back to Charon', () => {
  const chosen = selectBritishMaleVoice([
    {
      id: 'Puck',
      display_name: 'Puck',
      gender: 'male',
      language_code: 'en-US',
      accent: 'American',
      description: 'Playful and energetic',
    },
    {
      id: 'Kore',
      display_name: 'Kore',
      gender: 'female',
      language_code: 'en-GB',
      accent: 'British',
      description: 'Calm and articulate',
    },
    {
      id: 'Alastair',
      display_name: 'Alastair',
      gender: 'male',
      language_code: 'en-GB',
      accent: 'British',
      description: 'Calm, composed, articulate baritone',
    },
  ]);

  assert.equal(chosen.voiceName, 'Alastair');
  assert.equal(chosen.displayName, 'Alastair (British)');

  assert.deepEqual(selectBritishMaleVoice([]), FALLBACK_VOICE);
});
