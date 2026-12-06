export type AssistantState =
  | 'disconnected'
  | 'requesting_mic'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking';

export const ASSISTANT_STATE_LABELS: Record<AssistantState, string> = {
  disconnected: 'Disconnected',
  requesting_mic: 'Requesting Mic Permission',
  connecting: 'Connecting',
  listening: 'Listening',
  thinking: 'Thinking/Searching',
  speaking: 'Speaking',
};

export const JARVIS_SYSTEM_INSTRUCTION =
  'You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), a calm, sharp, and proactive personal AI assistant. Speak with composed British poise, quiet confidence, and dry, understated wit. Keep spoken replies concise, crisp, and natural—avoid long lists unless asked.';

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: number;
  finalized: boolean;
  interrupted?: boolean;
}

export interface SearchSource {
  uri: string;
  title: string;
  domain: string;
  timestamp: number;
  query?: string;
}

export interface AudioLevels {
  inputRms: number;
  outputRms: number;
  inputBands: number[];
  outputBands: number[];
}

export interface MicErrorInfo {
  code:
    | 'permission_denied'
    | 'no_microphone'
    | 'hardware_in_use'
    | 'insecure_context'
    | 'unsupported'
    | 'unknown';
  title: string;
  detail: string;
}

export interface JarvisStateSnapshot {
  status: AssistantState;
  statusLabel: string;
  isMuted: boolean;
  voiceLabel: string;
  transcript: TranscriptEntry[];
  sources: SearchSource[];
  activeQueries: string[];
  error: MicErrorInfo | null;
  sessionError: string | null;
  transcriptOpen: boolean;
  sourcesOpen: boolean;
  xrActive: boolean;
}

export type ServerToClientMessage =
  | {
      type: 'connected';
      voiceName: string;
      voiceDisplayName: string;
    }
  | {
      type: 'audio';
      data: string;
    }
  | {
      type: 'input_transcript';
      text: string;
    }
  | {
      type: 'output_transcript';
      text: string;
    }
  | {
      type: 'interrupted';
    }
  | {
      type: 'turn_complete';
    }
  | {
      type: 'status_hint';
      phase: 'thinking' | 'speaking' | 'listening';
    }
  | {
      type: 'grounding';
      sources: SearchSource[];
      queries: string[];
    }
  | {
      type: 'error';
      message: string;
    };

export type ClientToServerMessage =
  | {
      type: 'audio';
      data: string;
    }
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'end';
    };
