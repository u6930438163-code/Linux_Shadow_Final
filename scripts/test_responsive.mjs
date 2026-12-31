import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';

const dataDir = await mkdtemp(path.join(tmpdir(), 'shadow-ui-test-'));
const token = randomBytes(32).toString('hex');
const socket = net.createServer();
await new Promise((resolve, reject) => {
  socket.once('error', reject);
  socket.listen(0, '127.0.0.1', resolve);
});
const port = socket.address().port;
await new Promise(resolve => socket.close(resolve));
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port),
    SHADOW_BIND_HOST: '127.0.0.1', SHADOW_ACCESS_TOKEN: token, SHADOW_ALLOWED_ORIGINS: '',
    SHADOW_DATA_DIR: dataDir }, stdio: 'ignore',
});
let browser;
try {
  let ready = false;
  for (let i = 0; i < 50; i++) {
    try { ready = (await fetch(base + '/api/health')).status === 401; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'Production server started');
  const auth = { Authorization: 'Bearer ' + token };
  for (const route of ['/api/health', '/api/state', '/api/vault', '/api/github/sync']) {
    assert.equal((await fetch(base + route)).status, 401);
    assert.equal((await fetch(base + route, { headers: auth })).status, 200);
  }
  assert.equal((await fetch(base + '/api/not-found', { headers: auth })).status, 404);
  assert.equal((await fetch(base + '/api/state', { headers: { ...auth, Origin: 'https://untrusted.invalid' } })).status, 403);
  const launch = () => chromium.launch({
    ...(process.env.SHADOW_BROWSER_BIN ? { executablePath: process.env.SHADOW_BROWSER_BIN } : {}),
    headless: true,
    args: ['--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      ...(process.env.SHADOW_BROWSER_BIN ? ['--single-process', '--no-zygote'] : [])],
  });
  const result = [];
  if (!process.env.SHADOW_BROWSER_BIN) browser = await launch();
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1280, 800], [1920, 1080]]) {
    if (process.env.SHADOW_BROWSER_BIN) browser = await launch();
    const context = await browser.newContext({
      viewport: { width, height }, httpCredentials: { username: 'shadow', password: token },
      hasTouch: width < 768, isMobile: width < 768, reducedMotion: 'reduce',
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      // Reproducible checks independent of external font availability.
      await page.route('https://fonts.googleapis.com/**', route => route.abort());
      await page.route('https://fonts.gstatic.com/**', route => route.abort());
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      const terminal = page.locator('#terminal-command-input');
      await terminal.waitFor();
      await terminal.fill('echo responsywnosc 123');
      assert.equal(await terminal.inputValue(), 'echo responsywnosc 123');
      const terminalBox = await terminal.boundingBox();
      const inViewport = box => box && box.x >= -1 && box.x + box.width <= width + 1;
      assert.ok(inViewport(terminalBox), `Terminal clipped at ${width}px`);
      const navigation = page.locator('header nav:visible');
      await navigation.getByRole('button', { name: 'Czat AI', exact: true }).click();
      const chat = page.locator('#chat-message-input');
      await chat.waitFor();
      assert.match(await page.locator('h1').first().innerText(), /Bastilla Mitek/);
      assert.match(await chat.getAttribute('placeholder'), /Bastilla Mitek/);
      const simpleHeight = (await chat.boundingBox()).height;
      await chat.fill('Wiersz testowy\n'.repeat(12));
      const chatBox = await chat.boundingBox();
      assert.ok(chatBox.height > simpleHeight, `Chat textarea failed to autosize at ${width}px`);
      assert.ok(inViewport(chatBox), `Chat input clipped at ${width}px`);
      if (width < 768) assert.ok(await chat.evaluate(e => parseFloat(getComputedStyle(e).fontSize)) >= 16);
      const buttons = await page.locator('.shadow-composer button').all();
      for (const button of buttons) assert.ok(inViewport(await button.boundingBox()), `Composer button clipped at ${width}px`);
      for (const name of ['Jądro i vLLM', 'Flota Lucy_01', 'Mesh & Hamachi', 'Shadow SI', 'Skarbiec v4', 'Bezpieczeństwo']) {
        await navigation.getByRole('button', { name, exact: true }).click();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width + 1, `Overflow on ${name} at ${width}px`);
        if (name === 'Skarbiec v4') {
          const title = page.locator('#vault-title');
          await title.fill('Próba');
          assert.equal(await title.inputValue(), 'Próba');
          assert.ok(inViewport(await title.boundingBox()), `Vault input clipped at ${width}px`);
        }
      }
      assert.equal(errors.length, 0, errors.join('\n'));
      const row = { viewport: `${width}x${height}`, terminalWidth: Math.round(terminalBox.width),
        chatWidth: Math.round(chatBox.width), autoHeight: [Math.round(simpleHeight), Math.round(chatBox.height)], allModules: 'PASS' };
      result.push(row);
      console.log(JSON.stringify(row));
    } finally {
      await context.close().catch(() => {});
      if (process.env.SHADOW_BROWSER_BIN) { await browser.close().catch(() => {}); browser = undefined; }
    }
  }
  console.log(`PASS: ${result.length} viewports and production HTTP checks`);
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null) {
    server.kill();
    await new Promise(resolve => server.once('exit', resolve));
  }
  await rm(dataDir, { recursive: true, force: true });
}
