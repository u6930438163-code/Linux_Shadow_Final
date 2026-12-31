import type { ShadowSiSystemState } from '../types/systemState';
import { markdownToTerminalText } from './lucyKnowledgeQa';
import {
  createGeminiInteractionsClient,
  DEFAULT_BASTILLA_GEMINI_MODELS,
  listProjectFilesTool,
  readProjectFileTool,
  searchProjectCodeTool,
  type GeminiInteractionsClient,
  type NikolaProjectToolContext,
} from './nikolaProjectAgent';
import { buildVaultContextForAi } from './operatorVault';

export const DEFAULT_NIKOLA_GEMINI_MODELS = DEFAULT_BASTILLA_GEMINI_MODELS;

const RATE_LIMIT_COOLDOWN_MS = 5 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

export function clearModelCooldownsForTest(): void {
  modelCooldownUntil.clear();
}

export function markModelRateLimited(model: string, nowMs = Date.now()): void {
  modelCooldownUntil.set(model, nowMs + RATE_LIMIT_COOLDOWN_MS);
}

export function isModelInCooldown(model: string, nowMs = Date.now()): boolean {
  const until = modelCooldownUntil.get(model);
  if (!until) return false;
  if (nowMs >= until) {
    modelCooldownUntil.delete(model);
    return false;
  }
  return true;
}

export function selectOrderedModels(
  candidates: readonly string[] = DEFAULT_NIKOLA_GEMINI_MODELS,
  nowMs = Date.now()
): string[] {
  const fresh: string[] = [];
  const cooled: string[] = [];
  for (const model of candidates) {
    if (isModelInCooldown(model, nowMs)) {
      cooled.push(model);
    } else {
      fresh.push(model);
    }
  }
  return [...fresh, ...cooled];
}

function isQuotaOrRateLimitError(msg: string): boolean {
  return /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg);
}

const READ_ONLY_INTERACTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'list_project_files',
    description:
      'List files and directories inside the current AI Studio project workspace (read-only).',
    parameters: {
      type: 'object',
      properties: {
        directory: {
          type: 'string',
          description: 'Optional relative directory path (e.g. ".", "src", "docs"). Defaults to ".".',
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'read_project_file',
    description:
      'Read a UTF-8 text file inside the current project workspace (read-only) with line numbers.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative file path inside the workspace (e.g. "package.json", "src/App.tsx").',
        },
        startLine: { type: 'integer', description: 'Optional 1-indexed start line.' },
        endLine: { type: 'integer', description: 'Optional 1-indexed end line.' },
      },
      required: ['path'],
    },
  },
  {
    type: 'function' as const,
    name: 'search_project_code',
    description: 'Search case-insensitively for a text substring across project source files (read-only).',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text substring to search for.' },
        directory: { type: 'string', description: 'Optional relative directory to limit search.' },
      },
      required: ['query'],
    },
  },
];

function executeReadOnlyToolCall(
  ctx: NikolaProjectToolContext,
  name: string,
  args: Record<string, unknown>
): Record<string, unknown> {
  const filePath =
    typeof args.path === 'string'
      ? args.path
      : typeof args.filePath === 'string'
        ? args.filePath
        : '';

  switch (name) {
    case 'list_project_files':
      return listProjectFilesTool(ctx, typeof args.directory === 'string' ? args.directory : '.');
    case 'read_project_file':
      return readProjectFileTool(
        ctx,
        filePath,
        typeof args.startLine === 'number' ? args.startLine : undefined,
        typeof args.endLine === 'number' ? args.endLine : undefined
      );
    case 'search_project_code':
      return searchProjectCodeTool(
        ctx,
        typeof args.query === 'string' ? args.query : '',
        typeof args.directory === 'string' ? args.directory : '.'
      );
    default:
      return { ok: false, error: `Nieznane narzędzie tylko do odczytu: ${name}` };
  }
}

export function buildCompactSystemSnapshot(state: ShadowSiSystemState): string {
  const operator = state.vllmEngine?.authorizedOperator || 'Mateusz Mitek';
  const fleetVessels = (state.fleet?.vessels || [])
    .slice(0, 10)
    .map((v) => `${v.callsign} (${v.status}, ${v.reactorGw} GW)`)
    .join(', ');
  const deployed = (state.deployedAssets || [])
    .map((a) => `${a.name} [${a.meshHamachiIp}, ${a.status}]`)
    .join(', ');
  const raidSummary = state.raidMirror?.enabled
    ? `RAID-10 AKTYWNY na ${state.raidMirror.primaryHostName} (${state.raidMirror.primaryHostIp}) ↔ ${state.raidMirror.failoverHostName} (${state.raidMirror.syncHealthPct}% SYNC)`
    : 'RAID nieaktywny';
  const subagentName = state.nikolaAgent?.displayName || 'Bastilla Mitek';
  const subagentSummary = state.nikolaAgent
    ? `${subagentName} · ${state.nikolaAgent.bridgeStatus} (${state.nikolaAgent.bridgeMode}, status=${state.nikolaAgent.status}, edycje=${state.nikolaAgent.totalChangesApplied})`
    : `${subagentName} · niepodłączony`;

  return [
    `System: ${state.osName} (${state.version}) · Jądro: ${state.kernelVersion} · Host: ${state.linux.currentUser}@${state.linux.hostname}`,
    `Operator: ${operator} · Izolacja sieci: ${state.networkIsolation?.mode ?? 'STANDARD_DOUBLE_VPN'} · Rozłączono wszystko: ${state.allDisconnected ? 'TAK' : 'NIE'}`,
    `Silnik SI: ${state.vllmEngine.modelId} · Primary: ${state.vllmEngine.primaryHost || state.vllmEngine.hostShip} (${state.vllmEngine.ramPinnedGb} GB RAM + ${state.vllmEngine.vramPinnedGb} GB VRAM @ ${state.vllmEngine.throughputTokensPerSec} tok/s) · Fallback: ${state.vllmEngine.fallbackHost || 'Lucy_01'}`,
    `RAID: ${raidSummary}`,
    `ShadowMesh/Hamachi: ${state.meshHamachi?.onlinePeers ?? 0}/${state.meshHamachi?.totalPeers ?? 0} węzłów (${state.meshHamachi?.topology ?? 'FULL_MESH'})`,
    `Flota (${state.fleet.vessels.length}/${state.fleet.totalVessels}, ${state.fleet.combinedReactorGw.toFixed(1)} GW): ${fleetVessels || 'brak'}`,
    `Wdrożone jednostki /root: ${deployed || 'brak'}`,
    `Sensory SSH+MCP: ${state.fleet.sensorGrid?.totalDetectedObjects ?? 0} obiektów w zasięgu`,
    `Subagent Gemini AI Studio: ${subagentSummary}`,
    buildVaultContextForAi(state.operatorVault),
  ].join('\n');
}

function formatConversationPrompt(
  prompt: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>
): string {
  const recent = history.slice(-10).filter((m) => m.content.trim().length > 0);
  if (recent.length === 0) {
    return prompt;
  }
  const transcript = recent
    .map((m) => `${m.role === 'user' ? 'Użytkownik' : 'Asystent'}: ${m.content.trim().slice(0, 1200)}`)
    .join('\n\n');
  return `Dotychczasowa rozmowa (kontekst):\n${transcript}\n\nNajnowsza wiadomość użytkownika:\n${prompt}`;
}

export interface NikolaFreeformChatInput {
  prompt: string;
  language: 'pl' | 'en';
  state: ShadowSiSystemState;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  workspaceRoot?: string;
  apiKey?: string;
  modelCandidates?: readonly string[];
  aiClient?: GeminiInteractionsClient;
  maxToolSteps?: number;
}

export interface NikolaFreeformChatResult {
  ok: true;
  text: string;
  modelUsed: string;
  filesInspected: string[];
}

export interface NikolaBridgeFailure {
  ok: false;
  error: string;
}

export async function invokeNikolaFreeformChat(
  input: NikolaFreeformChatInput
): Promise<NikolaFreeformChatResult | NikolaBridgeFailure> {
  const apiKey = (input.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const ai = input.aiClient ?? (apiKey ? createGeminiInteractionsClient(apiKey) : null);
  if (!ai) {
    return {
      ok: false,
      error: 'Brak klucza GEMINI_API_KEY po stronie serwera. Ustaw klucz w Settings > Secrets.',
    };
  }

  const models = selectOrderedModels(input.modelCandidates ?? DEFAULT_NIKOLA_GEMINI_MODELS);
  const operator = input.state.vllmEngine?.authorizedOperator || 'Mateusz Mitek';
  const subagentName = input.state.nikolaAgent?.displayName || 'Bastilla Mitek';
  const snapshot = buildCompactSystemSnapshot(input.state);
  const allowProjectTools = Boolean(input.workspaceRoot);

  const systemInstruction =
    input.language === 'en'
      ? [
          `You are **Bastilla Mitek**, the conversational AI interface of **${input.state.osName}** (operator: ${operator}), collaborating with project subagent **${subagentName}** (connected via server-side Gemini API in AI Studio).`,
          'You hold natural, intelligent, helpful free-form conversations in English (or Polish if the user switches) on ANY topic: general knowledge, science, history, programming, Linux, system design, math, creative ideas, and the live state of this application.',
          'Rules:',
          '1. Answer directly, warmly, and naturally. NEVER output robotic refusal banners like "insufficient verified context" or dump unrelated telemetry cards on casual/general questions.',
          '2. Use clean Markdown (short paragraphs, bullet lists, code blocks when helpful).',
          '3. For questions about the current app state (fleet, RAID, Mesh, isolation, vLLM, subagent), use the live snapshot below accurately. Note honestly when telemetry is simulated app state rather than real external hardware.',
          `4. If the user asks about files or code in this project, use the read-only workspace tools (list_project_files, read_project_file, search_project_code). Never fabricate file contents or claim you edited files during regular chat (for edits, point them to "Zleć zmiany kodu" handled by ${subagentName}).`,
          '5. If asked about real-time external world events you cannot verify, say so briefly and naturally.',
          '',
          'Live application state snapshot:',
          snapshot,
        ].join('\n')
      : [
          `Jesteś **Bastilla Mitek**, rozmowny interfejs SI systemu **${input.state.osName}** (Operator: ${operator}), współpracujący z subagentem projektowym **${subagentName}** (podłączonym przez serwerowy klucz Gemini API w AI Studio).`,
          'Prowadzisz naturalną, inteligentną, swobodną rozmowę po polsku (lub po angielsku, jeśli użytkownik pisze po angielsku) na DOWOLNY temat: wiedza ogólna, nauka, historia, programowanie, Linux, architektura, matematyka, pomysły, pisanie tekstów oraz bieżący stan tej aplikacji.',
          'Zasady:',
          '1. Odpowiadaj bezpośrednio, konkretnie i naturalnie — jak dobry, pomocny rozmówca. NIGDY nie zwracaj sztywnych komunikatów typu „niewystarczający zweryfikowany kontekst” i nie zalewaj użytkownika niezwiązaną kartą telemetrii na zwykłe pytania lub powitania.',
          '2. Używaj przejrzystego Markdown (akapity, wypunktowania, bloki kodu gdy pasują).',
          '3. Gdy użytkownik pyta o stan tej aplikacji (flota, RAID-10, Mesh, izolacja, vLLM, subagent Bastilla Mitek), opieraj się dokładnie na poniższym stanie. Uczciwie odróżniaj symulowane metryki aplikacji od prawdziwego sprzętu.',
          `4. Gdy użytkownik pyta o pliki lub kod tego projektu, użyj narzędzi tylko do odczytu (list_project_files, read_project_file, search_project_code). Nigdy nie wymyślaj zawartości plików ani nie twierdź, że zapisałaś zmiany w zwykłym czacie (do edycji kodu służy przycisk „Zleć zmiany kodu”, realizowany przez subagenta ${subagentName}).`,
          '5. Jeśli pytanie dotyczy bieżących wydarzeń ze świata w czasie rzeczywistym, których nie znasz, powiedz o tym krótko i naturalnie po ludzku.',
          '',
          'Aktualny stan aplikacji:',
          snapshot,
        ].join('\n');

  const initialPrompt = formatConversationPrompt(input.prompt, input.history || []);
  let lastError = 'Nie udało się uzyskać odpowiedzi od modelu Gemini.';

  for (const model of models) {
    const ctx: NikolaProjectToolContext = {
      workspaceRoot: input.workspaceRoot || process.cwd(),
      filesInspected: new Set<string>(),
      filesModified: new Set<string>(),
    };
    const maxSteps = allowProjectTools ? Math.max(1, Math.min(input.maxToolSteps ?? 4, 6)) : 1;
    let previousInteractionId: string | undefined;
    let nextInput: unknown = initialPrompt;

    try {
      for (let step = 0; step < maxSteps; step += 1) {
        const params: Record<string, unknown> = {
          model,
          input: nextInput,
          system_instruction: systemInstruction,
        };
        if (allowProjectTools) {
          params.tools = READ_ONLY_INTERACTION_TOOLS;
        }
        if (previousInteractionId) {
          params.previous_interaction_id = previousInteractionId;
        } else if (!allowProjectTools) {
          params.store = false;
        }

        const interaction = await ai.interactions.create(params);
        previousInteractionId = interaction.id;

        const calls = (interaction.steps ?? []).filter(
          (s) => s.type === 'function_call' && typeof s.name === 'string'
        );
        if (allowProjectTools && calls.length > 0 && step < maxSteps - 1) {
          const resultSteps = calls.map((call) => {
            const args =
              call.arguments && typeof call.arguments === 'object'
                ? call.arguments
                : {};
            const output = executeReadOnlyToolCall(ctx, call.name || '', args);
            return {
              type: 'function_result',
              call_id: call.id || '',
              name: call.name || 'unknown',
              result: JSON.stringify(output),
            };
          });
          nextInput = resultSteps;
          continue;
        }

        const text = (interaction.output_text || '').trim();
        if (text) {
          return {
            ok: true,
            text,
            modelUsed: model,
            filesInspected: Array.from(ctx.filesInspected),
          };
        }
        lastError = `Model ${model} zwrócił pustą odpowiedź.`;
        break;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      if (isQuotaOrRateLimitError(msg)) {
        markModelRateLimited(model);
      }
      continue;
    }
  }

  return { ok: false, error: lastError };
}

export interface NikolaTerminalCommandInput {
  rawCommand: string;
  cleanCommand: string;
  isRootPrefixed: boolean;
  state: ShadowSiSystemState;
  workspaceRoot?: string;
  apiKey?: string;
  modelCandidates?: readonly string[];
  aiClient?: GeminiInteractionsClient;
  maxToolSteps?: number;
}

export interface NikolaTerminalCommandResult {
  ok: true;
  output: string;
  summary: string;
  modelUsed: string;
  filesInspected: string[];
}

export async function invokeNikolaTerminalCommand(
  input: NikolaTerminalCommandInput
): Promise<NikolaTerminalCommandResult | NikolaBridgeFailure> {
  const apiKey = (input.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const ai = input.aiClient ?? (apiKey ? createGeminiInteractionsClient(apiKey) : null);
  if (!ai) {
    return {
      ok: false,
      error: 'Brak klucza GEMINI_API_KEY po stronie serwera. Ustaw klucz w Settings > Secrets.',
    };
  }

  const models = selectOrderedModels(input.modelCandidates ?? DEFAULT_NIKOLA_GEMINI_MODELS);
  const subagentName = input.state.nikolaAgent?.displayName || 'Bastilla Mitek';
  const snapshot = buildCompactSystemSnapshot(input.state);
  const recentHistory = (input.state.linux?.terminalHistory || [])
    .slice(-5)
    .map((h) => `$ ${h.command}`)
    .join('\n');
  const allowProjectTools = Boolean(input.workspaceRoot);

  const systemInstruction = [
    `Jesteś inteligentnym interpreterem powłoki terminala **${input.state.osName}** (subagent ${subagentName} · Gemini API).`,
    'Użytkownik wpisał w terminalu dowolne polecenie, zapytanie techniczne, dyrektywę lub zadanie — obsłuż je konkretnie, czysto i użytecznie w formacie przyjaznym dla terminala.',
    'Zasady:',
    '1. Odpowiadaj w języku polecenia użytkownika (domyślnie po polsku, albo po angielsku jeśli polecenie jest po angielsku).',
    '2. Formatuj wynik zwięźle i czytelnie jak output konsoli (krótkie sekcje, wypunktowania, kod/polecenia gdy pomocne; unikaj zbędnego gadulstwa).',
    '3. Jeśli polecenie dotyczy plików, struktury, konfiguracji, endpointów lub kodu tego projektu, użyj narzędzi tylko do odczytu (list_project_files, read_project_file, search_project_code), żeby podać prawdziwe dane z repozytorium.',
    '4. Jeśli polecenie zaczyna się od /root, uczciwie zaznacz jeśli nie wprowadzono zmian w bazie/plikach (tryb analizy/wykonania AI), ale w pełni zrealizuj merytoryczną część polecenia.',
    '5. Jeśli użytkownik podał standardowe polecenie linuksowe lub pytanie ogólne, podaj wynik, działający przykład lub naturalną odpowiedź.',
    '',
    'Stan aplikacji:',
    snapshot,
    recentHistory ? `\nOstatnie polecenia w terminalu:\n${recentHistory}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = input.isRootPrefixed
    ? `Polecenie /root w terminalu: ${input.cleanCommand}`
    : `Polecenie w terminalu: ${input.rawCommand}`;

  let lastError = 'Nie udało się przetworzyć polecenia w interpreterze AI.';

  for (const model of models) {
    const ctx: NikolaProjectToolContext = {
      workspaceRoot: input.workspaceRoot || process.cwd(),
      filesInspected: new Set<string>(),
      filesModified: new Set<string>(),
    };
    const maxSteps = allowProjectTools ? Math.max(1, Math.min(input.maxToolSteps ?? 4, 6)) : 1;
    let previousInteractionId: string | undefined;
    let nextInput: unknown = userPrompt;

    try {
      for (let step = 0; step < maxSteps; step += 1) {
        const params: Record<string, unknown> = {
          model,
          input: nextInput,
          system_instruction: systemInstruction,
        };
        if (allowProjectTools) {
          params.tools = READ_ONLY_INTERACTION_TOOLS;
        }
        if (previousInteractionId) {
          params.previous_interaction_id = previousInteractionId;
        } else if (!allowProjectTools) {
          params.store = false;
        }

        const interaction = await ai.interactions.create(params);
        previousInteractionId = interaction.id;

        const calls = (interaction.steps ?? []).filter(
          (s) => s.type === 'function_call' && typeof s.name === 'string'
        );
        if (allowProjectTools && calls.length > 0 && step < maxSteps - 1) {
          const resultSteps = calls.map((call) => {
            const args =
              call.arguments && typeof call.arguments === 'object'
                ? call.arguments
                : {};
            const output = executeReadOnlyToolCall(ctx, call.name || '', args);
            return {
              type: 'function_result',
              call_id: call.id || '',
              name: call.name || 'unknown',
              result: JSON.stringify(output),
            };
          });
          nextInput = resultSteps;
          continue;
        }

        const rawText = (interaction.output_text || '').trim();
        if (rawText) {
          const terminalText = markdownToTerminalText(rawText).trim();
          const inspected = Array.from(ctx.filesInspected);
          return {
            ok: true,
            output: terminalText,
            summary: `Wykonano polecenie "${input.cleanCommand.slice(0, 48)}" (${subagentName} · ${model}${inspected.length > 0 ? ` · pliki: ${inspected.length}` : ''})`,
            modelUsed: model,
            filesInspected: inspected,
          };
        }
        lastError = `Model ${model} zwrócił pusty wynik dla polecenia.`;
        break;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = msg;
      if (isQuotaOrRateLimitError(msg)) {
        markModelRateLimited(model);
      }
      continue;
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Safe recursive-descent arithmetic evaluator (no eval / no Function).
 * Supports +, -, *, /, %, ^, parentheses, decimals, and unary +/-.
 */
export function evaluateSafeArithmeticExpression(rawExpr: string): number | null {
  const cleaned = rawExpr.replace(/,/g, '.').replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 120) return null;
  if (!/^[0-9+\-*/%^().]+$/.test(cleaned)) return null;
  let pos = 0;

  const peek = () => cleaned[pos] ?? '';
  const consume = () => cleaned[pos++] ?? '';

  function parseExpression(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parsePower();
    if (left === null) return null;
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if (right === null) return null;
      if ((op === '/' || op === '%') && right === 0) return null;
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }

  function parsePower(): number | null {
    const base = parseUnary();
    if (base === null) return null;
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      if (Math.abs(exp) > 1000) return null;
      return Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number | null {
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    if (peek() === '-') {
      consume();
      const v = parseUnary();
      return v === null ? null : -v;
    }
    return parsePrimary();
  }

  function parsePrimary(): number | null {
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (val === null || peek() !== ')') return null;
      consume();
      return val;
    }
    const start = pos;
    let dotSeen = false;
    while ((peek() >= '0' && peek() <= '9') || (peek() === '.' && !dotSeen)) {
      if (peek() === '.') dotSeen = true;
      consume();
    }
    if (pos === start) return null;
    const num = Number(cleaned.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  }

  const result = parseExpression();
  if (result === null || pos !== cleaned.length || !Number.isFinite(result)) {
    return null;
  }
  return Math.round(result * 1e9) / 1e9;
}
