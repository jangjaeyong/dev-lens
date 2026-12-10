import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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

test('the panel restores its origin-local language synchronously and tracks storage events from other windows', async () => {
  const key = 'devlens.uiLanguage';
  const values = new Map([[key, 'en']]);
  let reads = 0;
  const storage = {
    getItem(name) { reads++; return values.get(name) ?? null; },
    setItem(name, value) { values.set(name, value); },
  };
  const panelWindow = Object.assign(new EventTarget(), { localStorage: storage });
  globalThis.window = panelWindow;
  globalThis.chrome = { get storage() { throw new Error('Extension storage should not be needed'); } };
  const panel = await modules.ssrLoadModule('/src/shared/uiLanguage.ts?panel=local-storage');
  const initialized = panel.initializeUiLanguage();
  assert.equal(panel.getUiLanguage(), 'en');
  assert.equal(panel.initializeUiLanguage(), initialized);
  await initialized;
  assert.equal(reads, 1);
  const dispatch = (name, storageArea = storage, newValue = null) => {
    panelWindow.dispatchEvent(Object.assign(new Event('storage'), { key: name, storageArea, newValue }));
  };

  await panel.setUiLanguage('ko');
  assert.equal(values.get(key), 'ko');
  values.set(key, 'en');
  dispatch('other-setting');
  dispatch(key, {});
  assert.equal(panel.getUiLanguage(), 'ko');
  dispatch(key, storage, 'en');
  assert.equal(panel.getUiLanguage(), 'en');
  values.delete(key);
  dispatch(key);
  assert.equal(panel.getUiLanguage(), 'ko');
  await panel.setUiLanguage('en');
  values.clear();
  dispatch(null);
  assert.equal(panel.getUiLanguage(), 'ko');
});

test('UI language is restored, saved independently of AI settings and synchronized across panels', async () => {
  const key = 'devlens.uiLanguage';
  const aiKey = 'devlens:ai_settings_v1';
  const saved = { [key]: 'en', [aiKey]: { language: 'ko' } };
  const listeners = [];
  const notify = (changes, area = 'local') => listeners.forEach(listener => listener(changes, area));
  globalThis.chrome = { storage: {
    onChanged: { addListener: listener => listeners.push(listener) },
    local: {
      get: async name => ({ [name]: saved[name] }),
      set: async values => {
        Object.assign(saved, values);
        notify(Object.fromEntries(Object.entries(values).map(([name, newValue]) => [name, { newValue }])));
      },
    },
  } };

  // Independent module instances represent the docked panel and a detached window.
  const openPanel = name => modules.ssrLoadModule(`/src/shared/uiLanguage.ts?panel=${name}`);
  const main = await openPanel('main');
  const detached = await openPanel('detached');
  assert.equal(main.getUiLanguage(), 'ko');
  await Promise.all([main.initializeUiLanguage(), detached.initializeUiLanguage()]);
  assert.equal(main.getUiLanguage(), 'en');
  assert.equal(detached.getUiLanguage(), 'en');
  const updates = [];
  const unsubscribe = detached.subscribeUiLanguage(() => updates.push(detached.getUiLanguage()));
  notify({ [key]: { newValue: 'ko' } }, 'session');
  notify({ [aiKey]: { newValue: { language: 'ko' } } });
  assert.equal(detached.getUiLanguage(), 'en');

  await main.setUiLanguage('ko');
  assert.deepEqual(saved, { [key]: 'ko', [aiKey]: { language: 'ko' } });
  assert.deepEqual(updates, ['ko']);
  const reopened = await openPanel('reopened');
  await reopened.initializeUiLanguage();
  assert.equal(reopened.getUiLanguage(), 'ko');
  await reopened.setUiLanguage('en');
  assert.equal(main.getUiLanguage(), 'en');
  assert.equal(saved[aiKey].language, 'ko');
  assert.deepEqual(updates, ['ko', 'en']);
  unsubscribe();
  notify({ [key]: { oldValue: 'en' } });
  assert.equal(detached.getUiLanguage(), 'ko');
  assert.deepEqual(updates, ['ko', 'en']);
});

test('a late initial read cannot undo a UI language choice made locally or in another panel', async () => {
  const key = 'devlens.uiLanguage';
  for (const source of ['local', 'another-panel']) {
    let resolveRead;
    let onChanged;
    globalThis.chrome = { storage: {
      onChanged: { addListener: callback => { onChanged = callback; } },
      local: {
        get: () => new Promise(resolve => { resolveRead = resolve; }),
        set: async () => {},
      },
    } };
    const panel = await modules.ssrLoadModule(`/src/shared/uiLanguage.ts?race=${source}`);
    const initialization = panel.initializeUiLanguage();
    if (source === 'local') await panel.setUiLanguage('en');
    else onChanged({ [key]: { newValue: 'en' } }, 'local');
    resolveRead({ [key]: 'ko' });
    await initialization;
    assert.equal(panel.getUiLanguage(), 'en', source);
  }
});

test('UI language changes labels while preserving captured JSON, AI output and the configured answer language', async t => {
  const { setUiLanguage } = await modules.ssrLoadModule('/src/shared/uiLanguage.ts');
  const { AiMarkdownView } = await modules.ssrLoadModule('/src/sidepanel/components/ai/AiMarkdownView.tsx');
  const { JsonViewer } = await modules.ssrLoadModule('/src/sidepanel/components/network/JsonViewer.tsx');
  const { buildNetworkDiagnosePrompt } = await modules.ssrLoadModule('/src/shared/utils/aiPrompts.ts');
  t.after(() => setUiLanguage('ko'));

  // The data deliberately contains an exact UI label to catch accidental translation.
  const original = '코드 복사';
  const body = { body: JSON.stringify({ message: original }), mimeType: 'application/json', base64Encoded: false };
  const request = { url: origin, method: 'GET', state: 'completed', resourceType: 'XHR',
    requestHeaders: [], responseHeaders: [], queryParams: [] };
  const render = (type, props) => renderToStaticMarkup(createElement(type, props));
  const prompt = answerLanguage => buildNetworkDiagnosePrompt(request, body, { language: answerLanguage, redactSensitiveData: false });
  for (const language of ['ko', 'en']) {
    await setUiLanguage(language);
    const markdown = render(AiMarkdownView, { markdown: original + '\n\n```text\n' + original + '\n```' });
    assert.match(markdown, /<p[^>]*>코드 복사<\/p>/);
    assert.match(markdown, /<code>코드 복사<\/code>/);
    assert.ok(markdown.includes(`>${language === 'en' ? 'Copy code' : '코드 복사'}</button>`));
    assert.match(render(JsonViewer, { formattedJson: body.body }), /class="json-string">&quot;코드 복사&quot;/);
    assert.match(prompt('ko').systemPrompt, /한국어로 답변/);
    assert.match(prompt('en').systemPrompt, /in English/);
    assert.ok(prompt('ko').userPrompt.includes(original));
  }
});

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
  request.requestHeaders[0].value = 'text/plain';
  request.requestBody = 'theme=light\r\npassword=first-example\r\nsecond-example\r\n';
  assert.doesNotMatch(build(true).userPrompt, /first-example|second-example/);
  assert.ok(build(false).userPrompt.includes('second-example'));
  for (const body of ['password=head&tail-secret\r\n', 'password=head&tail-secret', 'account password=tail-secret\r\n']) {
    request.requestBody = body;
    assert.doesNotMatch(build(true).userPrompt, /tail-secret/);
  }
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

test('a committed cookie move stays successful if only the final list refresh fails', async () => {
  const { storageManager } = await modules.ssrLoadModule('/src/background/storageManager.ts');
  const original = { name: 'theme', domain: 'a.example', path: '/', hostOnly: true, storeId: '0',
    value: 'light', secure: true, httpOnly: false, sameSite: 'lax', session: true };
  let jar = [original];
  globalThis.chrome = {
    tabs: { get: async () => tab },
    cookies: {
      getAll: async filter => {
        if (!filter.name) throw Error('Snapshot temporarily unavailable');
        return [...jar];
      },
      set: async details => {
        if (details.expirationDate === 1) {
          jar = jar.filter(cookie => cookie.path !== details.path);
          return null;
        }
        const replacement = { ...original, path: details.path, value: details.value };
        jar.push(replacement);
        return replacement;
      },
    },
  };
  const result = await storageManager.setCookie(tab.id, origin, { ...original, path: '/new', value: 'dark' }, original);
  assert.equal(result.ok, true);
  assert.equal(result.data.verified, true);
  assert.equal(result.data.refreshRequired, true);
  assert.deepEqual(jar.map(cookie => [cookie.path, cookie.value]), [['/new', 'dark']]);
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

test('captured JSON distinguishes missing, null, type, array order and 64-bit ID changes', async () => {
  const { parseCapturedJson, compareJson } = await modules.ssrLoadModule('/src/shared/utils/responseComparison.ts');
  const body = text => ({ body: text, base64Encoded: false, mimeType: 'application/json', size: text.length });
  const compare = (a, b, ignore = []) => {
    const left = parseCapturedJson(body(a));
    const right = parseCapturedJson(body(b));
    assert.ok('value' in left && 'value' in right);
    return compareJson(left.value, right.value, new Set(ignore));
  };
  const diff = compare(
    '{"arr":[1,2],"tag":null,"id":9223372036854775806,"str":"35","timestamp":1,"nested":{"timestamp":1}}',
    '{"arr":[2,1],"id":9223372036854775807,"str":35,"timestamp":2,"nested":{"timestamp":2},"a.b":true}',
    ['timestamp'],
  );
  assert.deepEqual(diff.rows.map(row => [row.path, row.change]), [
    ['$.arr[0]', '값 변경'], ['$.arr[1]', '값 변경'], ['$.tag', '삭제'], ['$.id', '값 변경'], ['$.str', '타입 변경'], ['$["a.b"]', '추가'],
  ]);
  assert.equal(diff.rows[3].after, '9223372036854775807');
  assert.deepEqual(compare('{"a":0.0100,"b":1e9}', '{"b":1000000000,"a":1e-2}').rows, []);
  assert.equal(compare('{"__proto__":false}', '{}').rows[0].change, '삭제');
  assert.equal(compare('[]', JSON.stringify(Array.from({ length: 201 }, (_, i) => i))).limited, true);
  for (const source of [undefined, body(''), body('{'), { ...body('[]'), truncated: true }, { ...body('[]'), fetchedFromUrl: true }]) {
    assert.ok('reason' in parseCapturedJson(source));
  }
});

test('older Chromium JSON parsers preserve long numeric tokens without confusing them with strings', async t => {
  const { parseCapturedJson, compareJson } = await modules.ssrLoadModule('/src/shared/utils/responseComparison.ts');
  const parse = JSON.parse;
  t.mock.method(JSON, 'parse', (text, revive) => parse(text, revive && function(key, value) { return revive.call(this, key, value); }));
  const read = value => parseCapturedJson({ body: value, mimeType: 'application/json' }).value;
  const left = read('{"1":"n01","2":"s12","value":0.100000000000000001}');
  const right = read('{"2":"s12","1":"n01","value":0.100000000000000002}');
  const diff = compareJson(left, right, new Set());
  assert.deepEqual(diff.rows.map(r => [r.path, r.before, r.after]), [['$.value', '0.100000000000000001', '0.100000000000000002']]);
  assert.ok('reason' in parseCapturedJson({ body: '{1:2}' }));
});

test('a replay assertion waits for rendered text and cancellation interrupts the wait', async t => {
  const { replayActionStep, cleanupReplayOverlay } = await modules.ssrLoadModule('/src/content/actionReplayer.ts');
  class ElementFixture {
    innerText = '';
    getBoundingClientRect() { return { width: 100, height: 20 }; }
  }
  const el = new ElementFixture();
  globalThis.HTMLElement = ElementFixture;
  globalThis.getComputedStyle = () => ({ visibility: 'visible' });
  t.after(() => { delete globalThis.HTMLElement; delete globalThis.getComputedStyle; });
  globalThis.document = { documentElement: null, querySelector: () => el };
  globalThis.window = { setTimeout, clearTimeout };
  const step = { replayId: 33, stepNumber: 1, totalSteps: 1, speed: 2,
    action: { type: 'assertion', condition: 'text', selector: '#message', expectedText: '저장 완료' } };
  const pending = replayActionStep(step);
  el.innerText = '저장\n  완료';
  assert.equal((await pending).status, 'success');
  globalThis.getComputedStyle = () => ({ visibility: 'hidden' });
  const hidden = replayActionStep({ ...step, replayId: 34 });
  cleanupReplayOverlay(34);
  assert.equal((await hidden).status, 'error');
});

test('an inserted assertion persists at its anchor, exports to both runners and stops failed replays', async () => {
  const id = 72;
  const sample = { type: 'click', id: 'before', selector: '#save', tabId: id, tagName: 'button', timestamp: 200, elapsedMs: 40, url: origin, button: 0 };
  const storageKey = 'devlens:recorder_sessions_v2';
  let saved = { [storageKey]: { [id]: {
    tabId: id, status: 'idle', actions: [sample, { ...sample, id: 'after' }], actionSeq: 2,
  } } };
  const sent = [];
  let completeCleanup;
  const cleaned = new Promise(resolve => { completeCleanup = resolve; });
  globalThis.chrome = {
    storage: { session: { get: async () => saved, set: async data => { saved = structuredClone(data); } } },
    tabs: {
      get: async () => ({ ...tab, id }),
      sendMessage: async (_tab, msg) => {
        if (msg.type.endsWith('CLEANUP')) { completeCleanup(); return { ok: true, data: { cleaned: true } }; }
        const { action } = msg.payload;
        sent.push(action.type);
        return { ok: true, data: { status: action.type === 'assertion' ? 'error' : 'success' } };
      },
    },
  };
  const { handleBackgroundRequest } = await modules.ssrLoadModule('/src/background/router.ts');
  const call = (type, payload) => handleBackgroundRequest({ type, payload, kind: 'request', target: 'background' });
  const assertion = { selector: '[role="status"]', condition: 'text', expectedText: "Saved 'ok'" };
  const inserted = await call('RECORDER:INSERT_ASSERTION', { tabId: id, afterActionId: 'before', assertion });
  assert.equal(inserted.ok, true);
  assert.deepEqual(inserted.data.actions.map(a => a.type), ['click', 'assertion', 'click']);
  assert.equal(saved[storageKey][id].actions[1].elapsedMs, sample.elapsedMs);
  const { generateExportCode, exportActionsAsJson } = await modules.ssrLoadModule('/src/shared/utils/recorderExporter.ts');
  const actions = inserted.data.actions;
  const opts = { maskPasswords: true };
  assert.equal(JSON.parse(exportActionsAsJson(actions, opts)).actions[1].expectedText, assertion.expectedText);
  for (const framework of ['playwright', 'puppeteer']) {
    const code = generateExportCode(actions, framework, opts);
    assert.ok(code.includes(JSON.stringify([assertion.selector, assertion.expectedText])));
    assert.match(code, /expect\.poll|waitForFunction/);
    new Script(code.replace(/^import .*$/gm, ''));
  }
  const navigation = { ...sample, type: 'navigation', navigationKind: 'spa', url: origin + '/saved' };
  const withNavigation = [actions[0], actions[1], navigation];
  assert.match(generateExportCode(withNavigation, 'playwright', opts), /toHaveURL/);
  assert.match(generateExportCode(withNavigation, 'puppeteer', opts), /window.location.href === targetUrl/);
  assert.equal((await call('RECORDER:REPLAY_START', { tabId: id, speed: 2 })).ok, true);
  await cleaned;
  const state = await call('RECORDER:REPLAY_GET_STATE', { tabId: id });
  assert.equal(state.data.status, 'error');
  assert.equal(state.data.stepResults.after.status, 'pending');
  assert.deepEqual(sent, ['click', 'assertion']);

  let entered, release;
  const waiting = new Promise(resolve => { entered = resolve; });
  const pendingResult = new Promise(resolve => { release = resolve; });
  globalThis.chrome.tabs.sendMessage = async (_tab, message) => {
    if (message.type.endsWith('CLEANUP')) {
      release({ ok: true, data: { status: 'error' } });
      return { ok: true };
    }
    if (message.payload.action.type === 'assertion') {
      entered();
      return pendingResult;
    }
    return { ok: true, data: { status: 'success' } };
  };
  await call('RECORDER:REPLAY_START', { tabId: id, speed: 2 });
  await waiting;
  const stopped = await call('RECORDER:REPLAY_STOP', { tabId: id });
  assert.equal(stopped.data.stepResults[actions[1].id].status, 'stopped');
  assert.equal(stopped.data.stepResults.after.status, 'pending');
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
