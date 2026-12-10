import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { build, createServer } from 'vite';

let modules;
const origin = 'https://a.example';
const tab = { id: 7, windowId: 1, url: origin, active: true };

before(async () => {
  // Load the extension's TypeScript modules with its normal import alias.
  modules = await createServer({
    configFile: false,
    resolve: { alias: { '@shared': fileURLToPath(new URL('../src/shared', import.meta.url)) } },
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
});

afterEach(() => {
  delete globalThis.chrome;
  delete globalThis.window;
  delete globalThis.document;
});
after(async () => { await modules?.close(); });

test('AI diagnosis masks repeated and encoded form fields before building the prompt', async () => {
  const { buildNetworkDiagnosePrompt } = await modules.ssrLoadModule('/src/shared/utils/aiPrompts.ts');
  const request = {
    url: origin, method: 'POST', resourceType: 'XHR', state: 'completed',
    requestHeaders: [{ name: 'content-type', value: 'application/x-www-form-urlencoded; charset=UTF-8' }],
    responseHeaders: [], queryParams: [],
    requestBody: 'theme=light&pass%77ord=first-example&password=second-example',
  };
  const build = redactSensitiveData =>
    buildNetworkDiagnosePrompt(request, undefined, { redactSensitiveData, language: 'en' });
  const masked = build(true);
  assert.doesNotMatch(masked.userPrompt, /first-example|second-example/);
  assert.match(masked.userPrompt, /theme=light/);
  assert.equal(masked.redaction.count, 2);
  assert.ok(build(false).userPrompt.includes(request.requestBody));
});

test('Clear All checks the document origin again when the script actually runs', async () => {
  const { storageManager } = await modules.ssrLoadModule('/src/background/storageManager.ts');
  let clears = 0;
  let injections = 0;
  globalThis.window = {
    location: new URL('https://b.example'),
    localStorage: { length: 0, clear() { clears++; } },
  };
  globalThis.chrome = {
    tabs: { get: async () => tab },
    scripting: { executeScript: async ({ func, args }) => {
      injections++;
      return [{ result: func(...args) }];
    } },
  };
  const result = await storageManager.clearWebStorageArea(tab.id, origin, 'localStorage');
  assert.equal(injections, 1);
  assert.equal(result.ok, false);
  assert.equal(clears, 0);
});

test('a rejected host-to-domain cookie edit preserves the original cookie', async () => {
  const { storageManager } = await modules.ssrLoadModule('/src/background/storageManager.ts');
  const original = {
    name: 'theme', domain: 'a.example', path: '/', hostOnly: true,
    secure: true, storeId: '0', value: 'light',
  };
  const jar = [original];
  let writes = 0;
  globalThis.chrome = {
    tabs: { get: async () => tab },
    cookies: {
      getAll: async () => [...jar],
      remove: async () => jar.pop(),
      set: async details => {
        writes++;
        if (details.expirationDate === 0) jar.pop();
        else throw new Error('Fixture write rejected');
      },
    },
  };
  const result = await storageManager.setCookie(tab.id, origin, {
    ...original, domain: '.a.example', value: 'dark', session: true,
    httpOnly: false, sameSite: 'lax',
  }, original);
  assert.equal(result.ok, false);
  assert.equal(writes, 1);
  assert.deepEqual(jar, [original]);
});

test('stopping a replay cancels the waiting step and lets a later replay proceed', async () => {
  const { replayActionStep, cleanupReplayOverlay } = await modules.ssrLoadModule('/src/content/actionReplayer.ts');
  let element = null;
  let scrolls = 0;
  globalThis.document = { documentElement: null, querySelector: () => element };
  globalThis.window = { setTimeout, clearTimeout };
  const step = {
    replayId: 1, stepNumber: 1, totalSteps: 1, speed: 2,
    action: { type: 'click', selector: '#target', button: 0 },
  };
  const pending = replayActionStep(step);
  cleanupReplayOverlay(1);
  element = { isConnected: true, scrollTo() { scrolls++; } };
  assert.equal((await pending).status, 'error');
  assert.equal((await replayActionStep(step)).status, 'error');

  const next = replayActionStep({
    ...step, replayId: 2,
    action: { type: 'scroll', selector: '#target', scrollY: 10, scrollX: 0, isWindow: false },
  });
  cleanupReplayOverlay(1);
  assert.equal((await next).status, 'success');
  assert.equal(scrolls, 1);
  cleanupReplayOverlay(2);
});

test('simultaneous captures reserve the window once and release it after preparation fails', async () => {
  const { screenshotManager } = await modules.ssrLoadModule('/src/background/screenshotManager.ts');
  const preparations = [];
  globalThis.chrome = { tabs: {
    get: async id => ({ ...tab, id }),
    sendMessage: async (id, message) => {
      assert.equal(message.type, 'CONTENT:SCREENSHOT_PREPARE');
      preparations.push(id);
      return { ok: false, error: { code: 'SCREENSHOT_ERROR', message: 'Fixture preparation failed' } };
    },
  } };
  const capture = tabId => screenshotManager.capture({ tabId, mode: 'full-page' });
  const results = await Promise.all([capture(7), capture(8)]);
  assert.ok(results.every(result => !result.ok));
  assert.equal(preparations.length, 1);
  await capture(8);
  assert.equal(preparations.length, 2);
  assert.equal(preparations[1], 8);
});

test('a clean watch build emits the classic content script declared in the manifest', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'devlens-watch-'));
  let watcher;
  t.after(async () => {
    await watcher?.close();
    await rm(outDir, { recursive: true, force: true });
  });
  watcher = await build({ logLevel: 'silent', build: { outDir, watch: {} } });
  await new Promise((resolve, reject) => {
    watcher.on('event', event => {
      if (event.code === 'ERROR') reject(event.error);
      if (event.code === 'END') resolve();
    });
  });
  const manifest = JSON.parse(await readFile(join(outDir, 'manifest.json'), 'utf8'));
  for (const { js } of manifest.content_scripts) {
    for (const script of js) {
      const code = await readFile(join(outDir, script), 'utf8');
      assert.ok(code.trim().length > 0);
      new Script(code, { filename: script });
    }
  }
});
