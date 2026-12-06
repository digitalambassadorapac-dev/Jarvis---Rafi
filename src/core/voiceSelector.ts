export interface VoiceCandidate {
  id?: string;
  display_name?: string;
  description?: string;
  gender?: string;
  language_code?: string;
  accent?: string;
  pitch?: string;
}

export interface SelectedVoice {
  voiceName: string;
  displayName: string;
}

export const FALLBACK_VOICE: SelectedVoice = {
  voiceName: 'Charon',
  displayName: 'Charon (Composed Male)',
};

/**
 * Ranks available prebuilt voices from liveAi.voices.list() to pick a calm,
 * articulate British male preset voice, falling back to Charon if none match.
 */
export function selectBritishMaleVoice(
  voices: VoiceCandidate[] | undefined | null,
): SelectedVoice {
  if (!Array.isArray(voices) || voices.length === 0) {
    return FALLBACK_VOICE;
  }

  let best: { voice: VoiceCandidate; score: number } | null = null;

  for (const voice of voices) {
    const id = voice.id?.trim();
    if (!id) continue;

    const gender = (voice.gender ?? '').toLowerCase();
    if (gender && gender !== 'male') continue;

    const lang = (voice.language_code ?? '').toLowerCase();
    const accent = (voice.accent ?? '').toLowerCase();
    const desc = (voice.description ?? '').toLowerCase();
    const name = (voice.display_name ?? id).toLowerCase();

    let score = 0;

    if (gender === 'male') score += 10;
    if (lang === 'en-gb') score += 45;
    else if (lang.startsWith('en')) score += 10;

    if (/british|uk|london|received pronunciation|oxford|england/.test(accent)) {
      score += 50;
    } else if (/british|uk|london|english/.test(desc)) {
      score += 30;
    }

    if (/calm|composed|articulate|refined|measured|warm|poised|clear|smooth|sophisticated|authoritative/.test(desc)) {
      score += 18;
    }
    if (/deep|baritone|steady|resonant/.test(desc)) {
      score += 8;
    }
    if (/energetic|excited|bubbly|playful|child|cartoon|whisper|raspy/.test(desc)) {
      score -= 20;
    }

    if (id === 'Charon' || name === 'charon') {
      score += 12;
    }

    if (!best || score > best.score) {
      best = { voice, score };
    }
  }

  if (!best || best.score < 20 || !best.voice.id) {
    return FALLBACK_VOICE;
  }

  const label = best.voice.display_name?.trim() || best.voice.id;
  const accentTag = best.voice.accent?.trim();
  return {
    voiceName: best.voice.id,
    displayName: accentTag ? `${label} (${accentTag})` : label,
  };
}
