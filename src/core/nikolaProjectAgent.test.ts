import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_BASTILLA_GEMINI_MODELS,
  listProjectFilesTool,
  readProjectFileTool,
  replaceInProjectFileTool,
  resolveSafeProjectPath,
  runNikolaProjectSubagent,
  searchProjectCodeTool,
  writeProjectFileTool,
  type GeminiInteractionsClient,
  type NikolaProjectToolContext,
} from './nikolaProjectAgent';

function createTempWorkspace(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-subagent-test-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'hello.ts'), 'export const greeting = "Hello World";\n', 'utf-8');
  fs.writeFileSync(path.join(dir, '.env'), 'SECRET_KEY=top-secret\n', 'utf-8');
  fs.writeFileSync(path.join(dir, 'data', 'shadow-si-state.json'), '{}', 'utf-8');
  return dir;
}

test('resolveSafeProjectPath blocks traversal, .env, data/, and disallowed write extensions', () => {
  const root = createTempWorkspace();
  try {
    assert.equal(resolveSafeProjectPath(root, '../etc/passwd').ok, false);
    assert.equal(resolveSafeProjectPath(root, '.env').ok, false);
    assert.equal(resolveSafeProjectPath(root, '.env.local').ok, false);
    assert.equal(resolveSafeProjectPath(root, 'data/shadow-si-state.json').ok, false);
    assert.equal(resolveSafeProjectPath(root, 'node_modules/pkg/index.js').ok, false);
    assert.equal(resolveSafeProjectPath(root, 'src/script.sh', { forWrite: true }).ok, false);

    const okRead = resolveSafeProjectPath(root, 'src/hello.ts');
    assert.equal(okRead.ok, true);
    const okWrite = resolveSafeProjectPath(root, 'src/hello.ts', { forWrite: true });
    assert.equal(okWrite.ok, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('workspace tools list, read, search, replace, write, and reject forbidden backdoor patterns', () => {
  const root = createTempWorkspace();
  try {
    const ctx: NikolaProjectToolContext = {
      workspaceRoot: root,
      filesInspected: new Set(),
      filesModified: new Set(),
    };

    const listed = listProjectFilesTool(ctx, '.');
    assert.equal(listed.ok, true);
    assert.deepEqual(listed.files, ['src/hello.ts']);

    const searched = searchProjectCodeTool(ctx, 'Hello World');
    assert.equal(searched.ok, true);
    assert.equal(searched.matches?.length, 1);
    assert.equal(searched.matches?.[0].file, 'src/hello.ts');

    const read = readProjectFileTool(ctx, 'src/hello.ts');
    assert.equal(read.ok, true);
    assert.match(read.content || '', /1: export const greeting = "Hello World";/);

    const blockedBackdoor = replaceInProjectFileTool(
      ctx,
      'src/hello.ts',
      '"Hello World"',
      'eval("1+1")'
    );
    assert.equal(blockedBackdoor.ok, false);
    assert.match(blockedBackdoor.error || '', /bezpieczeństwa/i);

    const replaced = replaceInProjectFileTool(
      ctx,
      'src/hello.ts',
      '"Hello World"',
      '"Witaj Bastilla Mitek"'
    );
    assert.equal(replaced.ok, true);
    assert.equal(
      fs.readFileSync(path.join(root, 'src', 'hello.ts'), 'utf-8'),
      'export const greeting = "Witaj Bastilla Mitek";\n'
    );

    const written = writeProjectFileTool(ctx, 'docs/NOTE.md', '# Notatka Bastilla Mitek\n');
    assert.equal(written.ok, true);
    assert.equal(fs.readFileSync(path.join(root, 'docs', 'NOTE.md'), 'utf-8'), '# Notatka Bastilla Mitek\n');
    assert.deepEqual(Array.from(ctx.filesModified).sort(), ['docs/NOTE.md', 'src/hello.ts']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runNikolaProjectSubagent executes Bastilla Mitek file edit via interactions.create tool calling', async () => {
  const root = createTempWorkspace();
  try {
    let callNum = 0;
    const mockAi: GeminiInteractionsClient = {
      interactions: {
        create: async () => {
          callNum += 1;
          if (callNum === 1) {
            return {
              id: 'int-sub-1',
              steps: [
                {
                  type: 'function_call',
                  id: 'fc-1',
                  name: 'read_project_file',
                  arguments: { filePath: 'src/hello.ts' },
                },
              ],
            };
          }
          if (callNum === 2) {
            return {
              id: 'int-sub-2',
              steps: [
                {
                  type: 'function_call',
                  id: 'fc-2',
                  name: 'replace_in_project_file',
                  arguments: {
                    filePath: 'src/hello.ts',
                    targetText: 'Hello World',
                    replacementText: 'Shadow SI v4.0.0',
                  },
                },
              ],
            };
          }
          return {
            id: 'int-sub-3',
            output_text: 'Zaktualizowano powitanie w pliku src/hello.ts na Shadow SI v4.0.0.',
          };
        },
      },
    };

    const outcome = await runNikolaProjectSubagent({
      workspaceRoot: root,
      prompt: 'Zmień powitanie w src/hello.ts na Shadow SI v4.0.0',
      operatorName: 'Mateusz Mitek',
      aiClient: mockAi,
      modelCandidates: ['gemini-helium'],
    });

    assert.equal(outcome.status, 'SUCCEEDED');
    assert.equal(outcome.agentName, 'Bastilla Mitek');
    assert.match(outcome.sessionId, /^ai-studio-bastilla-/);
    assert.equal(outcome.toolCallsCount, 2);
    assert.deepEqual(outcome.filesInspected, ['src/hello.ts']);
    assert.deepEqual(outcome.filesModified, ['src/hello.ts']);
    assert.match(outcome.result || '', /src\/hello\.ts/);
    assert.equal(
      fs.readFileSync(path.join(root, 'src', 'hello.ts'), 'utf-8'),
      'export const greeting = "Shadow SI v4.0.0";\n'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runNikolaProjectSubagent falls back across valid Gemini models on 429 and honestly reports BLOCKED', async () => {
  const root = createTempWorkspace();
  try {
    const triedModels: string[] = [];
    const fallbackAi: GeminiInteractionsClient = {
      interactions: {
        create: async (params: Record<string, unknown>) => {
          const model = String(params.model);
          triedModels.push(model);
          if (model === 'gemini-3.5-flash-lite') {
            throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
          }
          return { id: 'int-ok', output_text: 'Sprawdzono projekt za pomocą modelu zapasowego.' };
        },
      },
    };

    const okRes = await runNikolaProjectSubagent({
      workspaceRoot: root,
      prompt: 'Sprawdź projekt',
      operatorName: 'Mateusz Mitek',
      aiClient: fallbackAi,
      modelCandidates: DEFAULT_BASTILLA_GEMINI_MODELS,
    });
    assert.equal(okRes.status, 'SUCCEEDED');
    assert.equal(okRes.modelUsed, 'gemini-helium');
    assert.deepEqual(triedModels, ['gemini-3.5-flash-lite', 'gemini-helium']);

    const exhaustedAi: GeminiInteractionsClient = {
      interactions: {
        create: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
        },
      },
    };

    const blockedRes = await runNikolaProjectSubagent({
      workspaceRoot: root,
      prompt: 'Sprawdź projekt',
      operatorName: 'Mateusz Mitek',
      aiClient: exhaustedAi,
      modelCandidates: ['gemini-helium', 'gemini-4-hydrogen'],
    });
    assert.equal(blockedRes.status, 'BLOCKED');
    assert.match(blockedRes.error || '', /429 RESOURCE_EXHAUSTED|Settings > Secrets/);
    assert.match(blockedRes.error || '', /Bastilla Mitek/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent cannot access symlinked, hidden or sensitive files', () => {
  const root = createTempWorkspace();
  try {
    fs.symlinkSync(path.join(root, '.env'), path.join(root, 'src', 'alias.txt'));
    assert.equal(resolveSafeProjectPath(root, 'src/alias.txt').ok, false);
    assert.equal(resolveSafeProjectPath(root, '.npmrc').ok, false);
    assert.equal(resolveSafeProjectPath(root, 'src/credentials.json').ok, false);
    assert.equal(resolveSafeProjectPath(root, 'src/private.pem').ok, false);
    assert.equal(resolveSafeProjectPath(root, '.github/workflows/ci.yml', { forWrite: true }).ok, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
