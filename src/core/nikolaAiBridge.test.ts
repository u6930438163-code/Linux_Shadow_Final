import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { ShadowSiSystemState } from '../types/systemState';
import {
  clearModelCooldownsForTest,
  DEFAULT_NIKOLA_GEMINI_MODELS,
  evaluateSafeArithmeticExpression,
  invokeNikolaFreeformChat,
  invokeNikolaTerminalCommand,
  isModelInCooldown,
  markModelRateLimited,
  selectOrderedModels,
} from './nikolaAiBridge';
import type { GeminiInteractionsClient } from './nikolaProjectAgent';

const sampleState = {
  osName: 'Linux Shadow SI v4.0.0',
  version: '4.0.0-QUANTUM-OMNIPOINT',
  kernelVersion: '6.12.12-deb12-bookworm-shadow-si-v4-quantum-rt',
  allDisconnected: false,
  networkIsolation: { mode: 'STANDARD_DOUBLE_VPN' },
  linux: {
    hostname: 'linux-shadow',
    currentUser: 'root',
    workingDirectory: '/home/Root/linux-shadow-v4.0.0',
    terminalHistory: [{ id: 't1', command: 'sysinfo', output: 'OK', timestamp: '2026-12-06T00:00:00Z', isRootCommand: false }],
  },
  vllmEngine: {
    modelId: 'Lucy01-Shadow-SI-v4.0.0-Quantum-405B-PL-EN',
    hostShip: 'Orbital_station',
    primaryHost: 'Orbital_station',
    fallbackHost: 'Lucy_01',
    authorizedOperator: 'Mateusz Mitek',
    ramPinnedGb: 512,
    vramPinnedGb: 128,
    throughputTokensPerSec: 1680,
  },
  fleet: {
    totalVessels: 9,
    combinedReactorGw: 12500,
    vessels: [
      { callsign: 'LUCY-01', status: 'AKTYWNY', reactorGw: 1680 },
      { callsign: 'ORBITAL_STATION', status: 'AKTYWNA_W_UKRYCIU', reactorGw: 2450 },
    ],
    sensorGrid: { totalDetectedObjects: 11 },
  },
  meshHamachi: { onlinePeers: 13, totalPeers: 13, topology: 'FULL_MESH' },
  deployedAssets: [
    { name: 'Orbital_station', meshHamachiIp: '25.240.0.18', status: 'AKTYWNA_W_UKRYCIU' },
  ],
  raidMirror: {
    enabled: true,
    primaryHostName: 'Orbital_station',
    primaryHostIp: '25.240.0.18',
    failoverHostName: 'Lucy_01',
    syncHealthPct: 100,
  },
  nikolaAgent: {
    displayName: 'Bastilla Mitek',
    bridgeStatus: 'CONNECTED_AI_STUDIO',
    bridgeMode: 'AI_STUDIO_PROJECT_SUBAGENT',
    status: 'IDLE',
    totalChangesApplied: 2,
  },
} as unknown as ShadowSiSystemState;

test('DEFAULT_NIKOLA_GEMINI_MODELS uses valid non-paid Gemini aliases without gemini-3.1-flash-lite', () => {
  assert.deepEqual(DEFAULT_NIKOLA_GEMINI_MODELS, [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-hydrogen',
  ]);
  assert.equal(DEFAULT_NIKOLA_GEMINI_MODELS.includes('gemini-3.1-flash-lite' as never), false);
});

test('model cooldown puts rate-limited models behind healthy fallback models', () => {
  clearModelCooldownsForTest();
  const now = 1_000_000;
  assert.deepEqual(selectOrderedModels(['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'], now), [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-hydrogen',
  ]);
  markModelRateLimited('gemini-3.5-flash-lite', now);
  assert.equal(isModelInCooldown('gemini-3.5-flash-lite', now + 1000), true);
  assert.deepEqual(selectOrderedModels(['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'], now + 1000), [
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.5-flash-lite',
  ]);
  clearModelCooldownsForTest();
});

test('invokeNikolaFreeformChat uses interactions.create without temperature and falls back on 429', async () => {
  clearModelCooldownsForTest();
  const attempted: string[] = [];
  const seenParams: Array<Record<string, unknown>> = [];
  const fakeAi: GeminiInteractionsClient = {
    interactions: {
      create: async (params: Record<string, unknown>) => {
        seenParams.push(params);
        const model = String(params.model);
        attempted.push(model);
        if (model === 'gemini-3.5-flash-lite') {
          throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
        }
        return {
          id: 'int-1',
          output_text: 'Cześć Mateusz! WebSocket to pełnodupleksowe połączenie TCP między klientem a serwerem.',
        };
      },
    },
  };

  const res = await invokeNikolaFreeformChat({
    prompt: 'Wyjaśnij mi prosto czym jest WebSocket',
    language: 'pl',
    state: sampleState,
    aiClient: fakeAi,
  });

  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.modelUsed, 'gemini-helium');
    assert.match(res.text, /WebSocket/i);
  }
  assert.deepEqual(attempted, ['gemini-3.5-flash-lite', 'gemini-helium']);
  assert.equal('temperature' in seenParams[0], false);
  assert.equal('generation_config' in seenParams[0], false);
  assert.equal(isModelInCooldown('gemini-3.5-flash-lite'), true);
  clearModelCooldownsForTest();
});

test('invokeNikolaTerminalCommand supports read-only project tool calling via interactions.create', async () => {
  clearModelCooldownsForTest();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nikola-bridge-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'notes.txt'), 'Shadow SI v4.0.0 terminal ready\n', 'utf-8');
    let step = 0;
    const fakeAi: GeminiInteractionsClient = {
      interactions: {
        create: async () => {
          step += 1;
          if (step === 1) {
            return {
              id: 'int-term-1',
              steps: [
                {
                  type: 'function_call',
                  id: 'call-1',
                  name: 'read_project_file',
                  arguments: { path: 'notes.txt' },
                },
              ],
            };
          }
          return {
            id: 'int-term-2',
            output_text: '### Wynik inspekcji\n- Plik `notes.txt` zawiera: **Shadow SI v4.0.0 terminal ready**.',
          };
        },
      },
    };

    const res = await invokeNikolaTerminalCommand({
      rawCommand: 'sprawdź co jest w notes.txt',
      cleanCommand: 'sprawdź co jest w notes.txt',
      isRootPrefixed: false,
      state: sampleState,
      workspaceRoot: tmpDir,
      aiClient: fakeAi,
    });

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.deepEqual(res.filesInspected, ['notes.txt']);
      assert.match(res.output, /Shadow SI v4\.0\.0 terminal ready/);
      assert.doesNotMatch(res.output, /\*\*/);
      assert.match(res.summary, /Bastilla Mitek/);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    clearModelCooldownsForTest();
  }
});

test('evaluateSafeArithmeticExpression handles valid math safely and rejects invalid syntax', () => {
  assert.equal(evaluateSafeArithmeticExpression('256 * 12'), 3072);
  assert.equal(evaluateSafeArithmeticExpression('(100 + 50) / 3'), 50);
  assert.equal(evaluateSafeArithmeticExpression('2 ^ 10'), 1024);
  assert.equal(evaluateSafeArithmeticExpression('-5 + 12.5'), 7.5);
  assert.equal(evaluateSafeArithmeticExpression('10 / 0'), null);
  assert.equal(evaluateSafeArithmeticExpression('process.exit(1)'), null);
});
