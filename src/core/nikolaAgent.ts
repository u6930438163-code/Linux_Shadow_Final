import type { NikolaAgentState, NikolaAgentTask } from '../types/systemState';

export const BASTILLA_SUBAGENT_NAME = 'Bastilla Mitek' as const;

export const NIKOLA_AI_STUDIO_CAPABILITIES = [
  'Subagent Bastilla Mitek podłączony przez klucz GEMINI_API_KEY (server-side)',
  'Wprowadzanie zmian w projekcie w AI Studio (odczyt, wyszukiwanie i edycja plików)',
  'Przetwarzanie poleceń operatora i weryfikacja struktury kodu w projekcie',
  'Dwukierunkowy most subagenta z czatem i terminalem (Linux Shadow SI v4.0.0)',
  'Weryfikacja testów jednostkowych i walidacja kompilacji TypeScript',
  'Automatyczna synchronizacja wyników ze stanem Shadow SI',
];

export function createNikolaAgentState(): NikolaAgentState {
  return {
    displayName: BASTILLA_SUBAGENT_NAME,
    status: 'IDLE',
    bridgeStatus: 'CONNECTED_AI_STUDIO',
    bridgeMode: 'AI_STUDIO_PROJECT_SUBAGENT',
    bridgeLatencyMs: 0.1,
    capabilities: NIKOLA_AI_STUDIO_CAPABILITIES,
    totalChangesApplied: 0,
    tasks: [],
  };
}

export function recoverNikolaAgentState(current: NikolaAgentState | undefined): NikolaAgentState {
  const tasks = (current?.tasks ?? []).map((task) =>
    task.status === 'RUNNING'
      ? {
          ...task,
          status: 'BLOCKED' as const,
          completedAt: new Date().toISOString(),
          error: 'Sesja została przerwana podczas restartu serwera.',
        }
      : task
  );
  return {
    displayName: BASTILLA_SUBAGENT_NAME,
    status: 'IDLE',
    bridgeStatus: current?.bridgeStatus || 'CONNECTED_AI_STUDIO',
    bridgeMode: current?.bridgeMode || 'AI_STUDIO_PROJECT_SUBAGENT',
    bridgeLatencyMs: current?.bridgeLatencyMs ?? 0.1,
    capabilities: NIKOLA_AI_STUDIO_CAPABILITIES,
    lastProjectActionAt: current?.lastProjectActionAt,
    totalChangesApplied: current?.totalChangesApplied ?? 0,
    tasks,
  };
}

export function connectNikolaSubagentToAiStudio(
  current: NikolaAgentState | undefined,
  nowIso: string
): NikolaAgentState {
  return {
    displayName: BASTILLA_SUBAGENT_NAME,
    status: current?.status === 'WORKING' ? 'WORKING' : 'IDLE',
    bridgeStatus: 'CONNECTED_AI_STUDIO',
    bridgeMode: 'AI_STUDIO_PROJECT_SUBAGENT',
    bridgeLatencyMs: 0.1,
    capabilities: NIKOLA_AI_STUDIO_CAPABILITIES,
    lastProjectActionAt: nowIso,
    totalChangesApplied: current?.totalChangesApplied ?? 0,
    tasks: current?.tasks ?? [],
  };
}

export function createNikolaTask(
  current: NikolaAgentState | undefined,
  id: string,
  prompt: string,
  createdAt: string,
  executionMode: 'AI_STUDIO_PROJECT_BRIDGE' | 'EXTERNAL_RUNNER' = 'AI_STUDIO_PROJECT_BRIDGE'
): NikolaAgentState {
  const task: NikolaAgentTask = {
    id,
    prompt,
    status: 'RUNNING',
    createdAt,
    executionMode,
  };
  return {
    displayName: BASTILLA_SUBAGENT_NAME,
    status: 'WORKING',
    bridgeStatus: current?.bridgeStatus || 'CONNECTED_AI_STUDIO',
    bridgeMode: current?.bridgeMode || 'AI_STUDIO_PROJECT_SUBAGENT',
    bridgeLatencyMs: current?.bridgeLatencyMs ?? 0.1,
    capabilities: NIKOLA_AI_STUDIO_CAPABILITIES,
    lastProjectActionAt: current?.lastProjectActionAt,
    totalChangesApplied: current?.totalChangesApplied ?? 0,
    tasks: [task, ...(current?.tasks ?? [])].slice(0, 25),
  };
}

export function finishNikolaTask(
  current: NikolaAgentState | undefined,
  taskId: string,
  outcome: {
    status: 'SUCCEEDED' | 'BLOCKED';
    completedAt: string;
    sessionId?: string;
    result?: string;
    error?: string;
    executionMode?: 'AI_STUDIO_PROJECT_BRIDGE' | 'EXTERNAL_RUNNER';
    filesInspected?: string[];
    filesModified?: string[];
  }
): NikolaAgentState | null {
  if (!current?.tasks.some((task) => task.id === taskId && task.status === 'RUNNING')) {
    return null;
  }
  const tasks = current.tasks.map((task) =>
    task.id === taskId && task.status === 'RUNNING'
      ? { ...task, ...outcome }
      : task
  );
  const isSuccess = outcome.status === 'SUCCEEDED';
  const modifiedDelta = isSuccess
    ? Array.isArray(outcome.filesModified)
      ? outcome.filesModified.length
      : outcome.executionMode === 'EXTERNAL_RUNNER'
        ? 1
        : 0
    : 0;
  return {
    displayName: BASTILLA_SUBAGENT_NAME,
    status: tasks.some((task) => task.status === 'RUNNING') ? 'WORKING' : 'IDLE',
    bridgeStatus: current.bridgeStatus || 'CONNECTED_AI_STUDIO',
    bridgeMode: current.bridgeMode || 'AI_STUDIO_PROJECT_SUBAGENT',
    bridgeLatencyMs: current.bridgeLatencyMs ?? 0.1,
    capabilities: NIKOLA_AI_STUDIO_CAPABILITIES,
    lastProjectActionAt: outcome.completedAt,
    totalChangesApplied: (current.totalChangesApplied ?? 0) + modifiedDelta,
    tasks,
  };
}

export function normalizeSubagentText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ą/g, 'a')
    .replace(/ć/g, 'c')
    .replace(/ę/g, 'e')
    .replace(/ł/g, 'l')
    .replace(/ń/g, 'n')
    .replace(/ó/g, 'o')
    .replace(/ś/g, 's')
    .replace(/[źż]/g, 'z')
    .trim();
}

export function isConnectNikolaSubagentDirective(rawCommand: string): boolean {
  const norm = normalizeSubagentText(rawCommand);
  if (!norm) return false;
  if (norm.includes('?') || /^(?:czy|kto|jaki|jakie|gdzie|dlaczego|czemu|ile)\b/.test(norm)) {
    return false;
  }

  const mentionsAgentName = /\b(nikol[aeyęi]?|bastill[aeyęi]?|mitek|mitka)\b/.test(norm);
  const mentionsSubagent = /\b(subagent\w*|sub-agent\w*|agent\w*)\b/.test(norm);
  const mentionsProjectChanges =
    /(wprowadzani\w*\s+zmian|zmian\w*\s+w\s+(?:tym\s+)?projekcie|edycj\w*\s+projektu|zmiany\s+kodu|zmian\w*\s+kodu|do\s+zmian|przetwarzani\w*\s+polecen)/.test(
      norm
    );
  const mentionsConnectVerb =
    /(podlacz|podepnij|dolacz|aktywuj|wlacz|uruchom|skonfiguruj|zintegruj|connect|attach|enable)/.test(
      norm
    );
  const mentionsAiStudioOrGemini = /\b(ai\s*studio|studio|gemini)\b/.test(norm);

  if (mentionsAgentName && mentionsSubagent && (mentionsProjectChanges || mentionsConnectVerb || mentionsAiStudioOrGemini)) {
    return true;
  }

  if (mentionsAgentName && mentionsConnectVerb && (mentionsProjectChanges || mentionsAiStudioOrGemini)) {
    return true;
  }

  if (mentionsSubagent && mentionsProjectChanges && (mentionsConnectVerb || mentionsAiStudioOrGemini)) {
    return true;
  }

  return false;
}

export function activateSoleSecureBastillaChannel<
  T extends {
    osName: string;
    vllmEngine?: { authorizedOperator?: string };
    chat: {
      duplexChannelId: string;
      channelName: string;
      activeRelayNode: string;
      pingMs: number;
      encryptionMode: string;
      messages: Array<{
        id: string;
        role: 'operator' | 'assistant' | 'system';
        author: string;
        text: string;
        timestamp: string;
        modelUsed?: string;
        backgroundAction?: string;
        targetChannel?: string;
      }>;
      interactiveOptions: unknown[];
      backgroundLogs: Array<{
        id: string;
        timestamp: string;
        source: string;
        message: string;
        level: 'INFO' | 'SUCCESS' | 'WARNING' | 'SECURE';
      }>;
      attachedEntity?: string;
      attachedVersion?: string;
      detachedEntities?: string[];
      soleParticipantActive?: boolean;
    };
  },
>(state: T, nowIso: string, channelSeed?: string): T {
  const prevChannelId = state.chat.duplexChannelId;
  const suffix =
    channelSeed ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const nextChannelId = `sec-bastilla-${suffix}`;
  const operator = state.vllmEngine?.authorizedOperator || 'Mateusz Mitek';
  const detached = ['Nikola', 'Lucy_01', 'echo-2809', 'omega-relay-07'];

  return {
    ...state,
    chat: {
      ...state.chat,
      duplexChannelId: nextChannelId,
      channelName: 'Zabezpieczony Kanał · Bastilla Mitek',
      activeRelayNode: 'Bastilla Mitek · Gemini AI Studio',
      encryptionMode: 'HTTPS TLS 1.3 (Gemini API) · Kanał Wyłączny',
      attachedEntity: BASTILLA_SUBAGENT_NAME,
      attachedVersion: 'Gemini AI Studio Subagent',
      detachedEntities: detached,
      soleParticipantActive: true,
      messages: [
        {
          id: `msg-bastilla-sec-${suffix}`,
          role: 'assistant',
          author: `${BASTILLA_SUBAGENT_NAME} · Kanał Wyłączny`,
          text:
            `**[${BASTILLA_SUBAGENT_NAME} · Nowy zabezpieczony kanał wyłączny]**\n\n` +
            `Kanał czatu został zmieniony z \`${prevChannelId}\` na **\`${nextChannelId}\`**. Wszystkie pozostałe instancje (${detached.join(', ')}) zostały odpięte — rozmawiasz teraz wyłącznie ze mną.\n` +
            `- **Uczestnicy:** wyłącznie **${operator}** ↔ **${BASTILLA_SUBAGENT_NAME}** (subagent Gemini AI Studio).\n` +
            `- **Szyfrowanie transportu:** HTTPS TLS 1.3 do Gemini API (klucz \`GEMINI_API_KEY\` pozostaje wyłącznie po stronie serwera).\n` +
            `- **Synchronizacja GitHub \`main\`:** W kontenerze aplikacji nie ma repozytorium \`.git\` ani poświadczeń GitHub — aby wypchnąć zmiany i włączyć automatyczną dwustronną synchronizację, użyj panelu **GitHub** w AI Studio.\n\n` +
            `Gotowa do rozmowy i wykonywania poleceń w projekcie.`,
          timestamp: nowIso,
          modelUsed: 'Gemini AI Studio · Kanał Wyłączny',
          backgroundAction: `Rotacja kanału → ${nextChannelId} · Wyłączny: Bastilla Mitek`,
          targetChannel: 'NIKOLA_AI',
        },
      ],
      backgroundLogs: [
        {
          id: `log-sec-chan-${suffix}`,
          timestamp: nowIso,
          source: 'bastilla-secure-channel',
          message: `Utworzono nowy wyłączny kanał zabezpieczony ${nextChannelId} (Bastilla Mitek). Odpięto: ${detached.join(', ')}.`,
          level: 'SECURE',
        },
        ...state.chat.backgroundLogs,
      ].slice(0, 40),
    },
  };
}
