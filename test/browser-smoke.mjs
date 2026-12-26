import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe')
      : null,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(`Could not locate Chrome binary. Checked: ${candidates.join(', ')}`);
}

async function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // retry
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  constructor(wsUrl, sessionId = null) {
    this.wsUrl = wsUrl;
    this.sessionId = sessionId;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ws = null;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (err) => reject(err));
      ws.addEventListener('message', (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          if (this.sessionId && msg.sessionId && msg.sessionId !== this.sessionId) return;
          const handlers = this.listeners.get(msg.method) || [];
          for (const h of handlers) h(msg.params);
        }
      });
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(handler);
  }

  send(method, params = {}, useSession = true) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (useSession && this.sessionId) payload.sessionId = this.sessionId;
      this.ws.send(JSON.stringify(payload));
    });
  }

  async evalJson(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Runtime eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
    }
  }
}

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  z: { key: 'z', code: 'KeyZ', windowsVirtualKeyCode: 90 },
  d: { key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68 },
};

async function pressKey(cdp, name) {
  const def = KEY_DEFS[name];
  if (!def) throw new Error(`Unknown key: ${name}`);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.windowsVirtualKeyCode,
    nativeVirtualKeyCode: def.windowsVirtualKeyCode,
  });
  await sleep(30);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: def.key,
    code: def.code,
    windowsVirtualKeyCode: def.windowsVirtualKeyCode,
    nativeVirtualKeyCode: def.windowsVirtualKeyCode,
  });
}

async function main() {
  const serverPort = await getFreePort();
  const cdpPort = await getFreePort();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'prism-shift-chrome-'));

  const serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'serve.mjs')], {
    cwd: ROOT_DIR,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(serverPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let chromeProc = null;
  let cdp = null;

  try {
    const baseUrl = `http://127.0.0.1:${serverPort}`;
    await waitForHttp(baseUrl);
    console.log(`[smoke] Static dist server running at ${baseUrl}`);

    const chromeBin = findChromeBinary();
    const chromeArgs = [
      `--remote-debugging-port=${cdpPort}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${userDataDir}`,
      '--window-size=1280,720',
      '--window-position=40,40',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-popup-blocking',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-features=Translate,OptimizationHints,MediaRouter',
      'about:blank',
    ];
    console.log(`[smoke] Launching Chrome: ${chromeBin} (cdp port ${cdpPort})`);
    chromeProc = spawn(chromeBin, chromeArgs, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
    });

    let chromeStderr = '';
    chromeProc.stderr?.on('data', (chunk) => {
      chromeStderr += chunk.toString();
    });
    chromeProc.on('exit', (code, signal) => {
      if (code !== null && code !== 0) {
        console.error(`[smoke] Chrome exited early (code=${code}, signal=${signal})`);
      }
    });

    let targets = null;
    let browserWsUrl = null;
    const deadline = Date.now() + 35000;
    while (Date.now() < deadline) {
      let portToTry = cdpPort;
      const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
      if (existsSync(activePortFile)) {
        try {
          const lines = (await readFile(activePortFile, 'utf8')).trim().split(/\r?\n/);
          const parsedPort = Number(lines[0]);
          if (parsedPort > 0) {
            portToTry = parsedPort;
            if (lines[1]) {
              browserWsUrl = `ws://127.0.0.1:${parsedPort}${lines[1].trim()}`;
            }
          }
        } catch {
          // ignore race while Chrome writes file
        }
      }

      for (const host of ['127.0.0.1', 'localhost']) {
        try {
          const res = await fetch(`http://${host}:${portToTry}/json/list`);
          if (res.ok) {
            const list = await res.json();
            if (Array.isArray(list) && list.some((t) => t.type === 'page' && t.webSocketDebuggerUrl)) {
              targets = list;
              break;
            }
          }
        } catch {
          // retry
        }
      }
      if (targets || browserWsUrl) break;
      await sleep(250);
    }

    if (targets) {
      const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      assert.ok(pageTarget, 'No debuggable Chrome page target found');
      cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
      await cdp.connect();
    } else if (browserWsUrl) {
      console.log(`[smoke] Connecting via DevToolsActivePort browser WS: ${browserWsUrl}`);
      cdp = new CdpClient(browserWsUrl);
      await cdp.connect();
      const { targetInfos } = await cdp.send('Target.getTargets', {}, false);
      let page = targetInfos.find((t) => t.type === 'page');
      if (!page) {
        const created = await cdp.send('Target.createTarget', { url: 'about:blank' }, false);
        page = { targetId: created.targetId };
      }
      const attached = await cdp.send(
        'Target.attachToTarget',
        { targetId: page.targetId, flatten: true },
        false
      );
      cdp.sessionId = attached.sessionId;
    } else {
      throw new Error(
        `Timed out waiting for Chrome CDP on port ${cdpPort}. Chrome stderr:\n${chromeStderr.slice(0, 1200)}`
      );
    }

    const consoleErrors = [];
    const pageExceptions = [];
    const failedRequests = [];

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageExceptions.push(p.exceptionDetails?.text || JSON.stringify(p));
    });
    cdp.on('Network.loadingFailed', (p) => {
      failedRequests.push(`${p.errorText} (${p.type})`);
    });
    cdp.on('Network.responseReceived', (p) => {
      if (p.response.status >= 400) {
        failedRequests.push(`HTTP ${p.response.status} ${p.response.url}`);
      }
    });

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // Set muted audio preference and OWA score recorder BEFORE page load
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        try {
          window.localStorage.setItem('rainline.audio', '{"volume":0.8,"muted":true}');
        } catch {}
        window.__OWA_SCORES__ = [];
        window.OWA = {
          score(value, opts) {
            window.__OWA_SCORES__.push({ value, opts });
          },
        };
      `,
    });

    await cdp.send('Page.navigate', { url: `${baseUrl}/?mute=1` });
    await sleep(1400);

    // 1. Check viewport fit, renderer, and initial state
    const layoutAndDebug = await cdp.evalJson(`({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      debug: window.__GAME_DEBUG__,
    })`);

    console.log('[smoke] Initial state:', JSON.stringify(layoutAndDebug));
    assert.ok(layoutAndDebug.debug, 'window.__GAME_DEBUG__ must be exposed');
    assert.equal(layoutAndDebug.debug.mode, 'title');
    assert.equal(layoutAndDebug.debug.muted, true);
    assert.ok(
      layoutAndDebug.scrollHeight <= layoutAndDebug.innerHeight + 2,
      `Vertical scrollbar detected: scrollHeight=${layoutAndDebug.scrollHeight} > innerHeight=${layoutAndDebug.innerHeight}`
    );
    assert.ok(
      layoutAndDebug.scrollWidth <= layoutAndDebug.innerWidth + 2,
      `Horizontal scrollbar detected: scrollWidth=${layoutAndDebug.scrollWidth} > innerWidth=${layoutAndDebug.innerWidth}`
    );
    if (process.env.REQUIRE_NVIDIA === '1') {
      assert.match(
        layoutAndDebug.debug.renderer,
        /NVIDIA/i,
        `Expected NVIDIA WebGL renderer, got: ${layoutAndDebug.debug.renderer}`
      );
    }

    // Every top bar control must stay on screen on a phone
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(300);
    const offScreen = await cdp.evalJson(`[...document.querySelectorAll('.hud-panel, .hud-panel *, .hud-actions button')]
      .map((el) => ({ name: el.title || el.className, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.left < 0 || box.right > window.innerWidth))
      .map(({ name }) => name)`);
    assert.deepEqual(offScreen, [], `Off screen on a phone: ${offScreen.join(', ')}`);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(300);

    // 2. Click center of viewport to start Level 1 immediately
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: 640,
      y: 360,
      button: 'left',
      clickCount: 1,
    });
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: 640,
      y: 360,
      button: 'left',
      clickCount: 1,
    });
    await sleep(300);

    const afterStart = await cdp.evalJson('window.__GAME_DEBUG__');
    assert.equal(afterStart.mode, 'playing', 'Clicking center must enter active gameplay');

    const beforeShot = await cdp.send('Page.captureScreenshot', { format: 'png' });

    // 3. Push Prism 1 right onto Goal 1 (2 moves -> lit emerald prism + unlit sapphire prism!)
    await pressKey(cdp, 'ArrowRight');
    await sleep(220);
    await pressKey(cdp, 'd');
    await sleep(550);

    const midState = await cdp.evalJson('window.__GAME_DEBUG__');
    console.log('[smoke] Mid-gameplay state:', JSON.stringify(midState));
    assert.equal(midState.moves, 2);
    assert.equal(midState.litPrisms, 1);
    assert.equal(midState.player.x, 5);
    assert.equal(midState.player.y, 2);

    const coverShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    assert.notEqual(
      coverShot.data,
      beforeShot.data,
      'Canvas screenshot must visually change after movement'
    );
    await writeFile(path.join(ROOT_DIR, 'cover.png'), Buffer.from(coverShot.data, 'base64'));
    console.log('[smoke] Wrote 1280x720 mid-gameplay screenshot to cover.png');

    // 4. Finish solving Level 1 (6 more moves -> 8 total, exact Par!)
    const finishMoves = [
      'ArrowLeft',
      'ArrowLeft',
      'ArrowDown',
      'ArrowDown',
      'ArrowRight',
      'ArrowRight',
    ];
    for (const k of finishMoves) {
      await pressKey(cdp, k);
      await sleep(170);
    }
    await sleep(450);

    const solvedState = await cdp.evalJson(`({
      debug: window.__GAME_DEBUG__,
      owaScores: window.__OWA_SCORES__,
    })`);
    console.log('[smoke] Level 1 solved state:', JSON.stringify(solvedState));
    assert.equal(solvedState.debug.mode, 'level_clear');
    assert.equal(solvedState.debug.moves, 8);
    assert.equal(solvedState.debug.litPrisms, 2);
    assert.ok(solvedState.debug.score >= 500, 'Score must increase after Level 1 clear');
    assert.ok(
      solvedState.owaScores.length >= 1,
      'window.OWA.score must be called on Level 1 clear'
    );
    assert.equal(solvedState.owaScores[0].value, solvedState.debug.score);
    assert.equal(solvedState.owaScores[0].opts.unit, 'pts');

    // 5. Advance to Level 2 via Enter and test move + Undo (Z)
    await pressKey(cdp, 'Enter');
    await sleep(300);
    const l2Start = await cdp.evalJson('window.__GAME_DEBUG__');
    assert.equal(l2Start.mode, 'playing');
    assert.equal(l2Start.levelIndex, 1);

    await pressKey(cdp, 'ArrowRight');
    await sleep(180);
    const l2Moved = await cdp.evalJson('window.__GAME_DEBUG__');
    assert.equal(l2Moved.moves, 1);

    await pressKey(cdp, 'z');
    await sleep(180);
    const l2Undone = await cdp.evalJson('window.__GAME_DEBUG__');
    assert.equal(l2Undone.moves, 0);

    // 6. Verify zero runtime/network errors
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageExceptions, [], `Uncaught exceptions: ${pageExceptions.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Failed HTTP requests: ${failedRequests.join('; ')}`);

    console.log('[smoke] ALL GPU PLAYABILITY CHECKS PASSED!');
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) {
      try {
        chromeProc.kill();
      } catch {
        // ignore
      }
    }
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
    await sleep(250);
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error('[smoke] FAILED:', err);
  process.exit(1);
});
