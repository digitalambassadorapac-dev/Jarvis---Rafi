import http from 'node:http';
import path from 'node:path';
import { existsSync } from 'node:fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  InteractionStatus,
  Modality,
  type LiveServerMessage,
} from '@google/genai';
import { extractGroundingSources, type RawGroundingMetadata } from './src/core/grounding.ts';
import {
  FALLBACK_VOICE,
  selectBritishMaleVoice,
  type SelectedVoice,
  type VoiceCandidate,
} from './src/core/voiceSelector.ts';
import {
  JARVIS_SYSTEM_INSTRUCTION,
  type ClientToServerMessage,
  type ServerToClientMessage,
} from './src/core/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MODEL_NAME = 'gemini-4-live';

// Dedicated module-scope v1beta client required by Gemini Live API & /voices.
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

let cachedVoicePromise: Promise<SelectedVoice> | null = null;

async function resolveJarvisVoice(): Promise<SelectedVoice> {
  if (!process.env.GEMINI_API_KEY) {
    return FALLBACK_VOICE;
  }
  if (!cachedVoicePromise) {
    cachedVoicePromise = (async () => {
      try {
        const response = await liveAi.voices.list({
          type: ['prebuilt'],
          gender: ['male'],
          page_size: 200,
        });
        const list = (response?.voices ?? []) as VoiceCandidate[];
        return selectBritishMaleVoice(list);
      } catch (err) {
        console.warn('[J.A.R.V.I.S.] Voice lookup fell back to default:', err);
        return FALLBACK_VOICE;
      }
    })();
  }
  return cachedVoicePromise;
}

function sendJson(ws: WebSocket, payload: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function getGroundingMetadata(message: LiveServerMessage): RawGroundingMetadata | undefined {
  const serverContent = message.serverContent as
    | (LiveServerMessage['serverContent'] & { groundingMetadata?: RawGroundingMetadata })
    | undefined;
  const topLevel = message as LiveServerMessage & { groundingMetadata?: RawGroundingMetadata };
  return serverContent?.groundingMetadata ?? topLevel.groundingMetadata;
}

async function handleLiveConnection(clientWs: WebSocket): Promise<void> {
  if (!process.env.GEMINI_API_KEY) {
    sendJson(clientWs, {
      type: 'error',
      message:
        'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets and try again.',
    });
    clientWs.close(1011, 'API key missing');
    return;
  }

  let closedByClient = false;
  let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let sessionReady = false;
  const pendingAudio: string[] = [];

  clientWs.on('close', () => {
    closedByClient = true;
    try {
      session?.close();
    } catch {
      // Ignore close race
    }
    session = null;
  });

  clientWs.on('error', () => {
    closedByClient = true;
    try {
      session?.close();
    } catch {
      // Ignore close race
    }
    session = null;
  });

  clientWs.on('message', (raw) => {
    let parsed: ClientToServerMessage;
    try {
      parsed = JSON.parse(raw.toString()) as ClientToServerMessage;
    } catch {
      return;
    }

    if (parsed.type === 'end') {
      closedByClient = true;
      try {
        session?.close();
      } catch {
        // Ignore close race
      }
      session = null;
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1000, 'Session ended');
      }
      return;
    }

    if (parsed.type === 'audio' && typeof parsed.data === 'string' && parsed.data.length > 0) {
      if (sessionReady && session) {
        try {
          session.sendRealtimeInput({
            audio: {
              data: parsed.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch (err) {
          console.error('[J.A.R.V.I.S.] Error forwarding audio chunk:', err);
        }
      } else if (pendingAudio.length < 24) {
        pendingAudio.push(parsed.data);
      }
      return;
    }

    if (parsed.type === 'text' && typeof parsed.text === 'string' && parsed.text.trim()) {
      if (sessionReady && session) {
        try {
          session.sendRealtimeInput({ text: parsed.text.trim() });
          sendJson(clientWs, { type: 'status_hint', phase: 'thinking' });
        } catch (err) {
          console.error('[J.A.R.V.I.S.] Error forwarding text input:', err);
        }
      }
    }
  });

  try {
    const selectedVoice = await resolveJarvisVoice();
    if (closedByClient || clientWs.readyState !== WebSocket.OPEN) {
      return;
    }

    const connectedSession = await liveAi.live.connect({
      model: MODEL_NAME,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: selectedVoice.voiceName,
            },
          },
        },
        systemInstruction: JARVIS_SYSTEM_INSTRUCTION,
        tools: [{ googleSearch: {} }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
      callbacks: {
        onopen: () => {
          // Handled once connect resolves so session handle is guaranteed ready
        },
        onmessage: (message: LiveServerMessage) => {
          if (closedByClient || clientWs.readyState !== WebSocket.OPEN) return;

          const content = message.serverContent;

          if (content?.inputTranscription?.text) {
            sendJson(clientWs, {
              type: 'input_transcript',
              text: content.inputTranscription.text,
            });
          }

          if (content?.outputTranscription?.text) {
            sendJson(clientWs, {
              type: 'output_transcript',
              text: content.outputTranscription.text,
            });
          }

          if (content?.interrupted) {
            sendJson(clientWs, { type: 'interrupted' });
          }

          if (message.toolCall) {
            sendJson(clientWs, { type: 'status_hint', phase: 'thinking' });
          }

          const grounding = extractGroundingSources(getGroundingMetadata(message));
          if (grounding.queries.length > 0 && grounding.sources.length === 0) {
            sendJson(clientWs, { type: 'status_hint', phase: 'thinking' });
          }
          if (grounding.sources.length > 0 || grounding.queries.length > 0) {
            sendJson(clientWs, {
              type: 'grounding',
              sources: grounding.sources,
              queries: grounding.queries,
            });
          }

          let emittedAudio = false;
          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              emittedAudio = true;
              sendJson(clientWs, {
                type: 'audio',
                data: part.inlineData.data,
              });
            }
          }

          const interactionStatus = (
            content as { interactionStatus?: InteractionStatus } | undefined
          )?.interactionStatus;
          if (!emittedAudio && interactionStatus === InteractionStatus.IN_PROGRESS) {
            sendJson(clientWs, { type: 'status_hint', phase: 'thinking' });
          }

          if (content?.turnComplete) {
            sendJson(clientWs, { type: 'turn_complete' });
          }
        },
        onerror: (event: ErrorEvent) => {
          if (closedByClient) return;
          const detail =
            (event as { message?: string })?.message ||
            'Gemini Live connection encountered an error.';
          sendJson(clientWs, { type: 'error', message: detail });
        },
        onclose: (event: CloseEvent) => {
          sessionReady = false;
          session = null;
          if (closedByClient) return;
          const reason = (event as { reason?: string })?.reason;
          if (reason && (event as { code?: number })?.code !== 1000) {
            sendJson(clientWs, {
              type: 'error',
              message: `Live session closed: ${reason}`,
            });
          }
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(1000, 'Upstream closed');
          }
        },
      },
    });

    if (closedByClient || clientWs.readyState !== WebSocket.OPEN) {
      connectedSession.close();
      return;
    }

    session = connectedSession;
    sessionReady = true;

    sendJson(clientWs, {
      type: 'connected',
      voiceName: selectedVoice.voiceName,
      voiceDisplayName: selectedVoice.displayName,
    });

    for (const chunk of pendingAudio.splice(0, pendingAudio.length)) {
      session.sendRealtimeInput({
        audio: {
          data: chunk,
          mimeType: 'audio/pcm;rate=16000',
        },
      });
    }
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Unable to establish Gemini Live session.';
    console.error('[J.A.R.V.I.S.] Failed to connect Gemini Live:', err);
    sendJson(clientWs, {
      type: 'error',
      message: /API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(message)
        ? 'Gemini API authentication failed. Please verify your API key in Settings > Secrets.'
        : /RESOURCE_EXHAUSTED|429/i.test(message)
          ? 'Gemini Live rate limit reached. Please wait a moment or check your billing tier in Settings > Secrets.'
          : message,
    });
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.close(1011, 'Connect failed');
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      model: MODEL_NAME,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/voice-info', async (_req, res) => {
    const voice = await resolveJarvisVoice();
    res.json(voice);
  });

  httpServer.on('upgrade', (request, socket, head) => {
    const host = request.headers.host || `localhost:${PORT}`;
    const url = new URL(request.url || '/', `http://${host}`);
    if (url.pathname === '/api/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    void handleLiveConnection(ws);
  });

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && existsSync(path.join(distDir, 'index.html'));

  if (isProd) {
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`[J.A.R.V.I.S.] Server listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
