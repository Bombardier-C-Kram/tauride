#!/usr/bin/env node
/* eslint-disable no-console, no-await-in-loop, max-len */
// Drives the zero-footprint bundle (node mk zf) in headless Chrome against a
// fake RIDE WebSocket server (fake-ride.js, scripted by fake-ride-script.js),
// covering what zf-smoke.js cannot: the WebSocket queue in src/init.js, a line
// executed from the session, an editor round trip and a preference persisted
// in localStorage across a reload. Every wait is a poll of a DOM or protocol
// condition with a timeout.
//
//   node tools/zf-ws-smoke.js [dir]  dir defaults to _/zf
//   CHROME=/path/to/chrome           as for zf-smoke.js
//
// Needs a global WebSocket (Node 22 or later) to speak the DevTools protocol.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const fakeRide = require('./fake-ride');
const script = require('./fake-ride-script');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', '_', 'zf'));
const chrome = process.env.CHROME
  || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const WAIT_MS = 20000;

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Minimal DevTools protocol client over the page's WebSocket.
const connectCdp = (url) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  let id = 0;
  const calls = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && calls.has(msg.id)) {
      const { ok, no } = calls.get(msg.id);
      calls.delete(msg.id);
      if (msg.error) no(new Error(`${msg.error.message}`)); else ok(msg.result);
    } else if (msg.method) listeners.forEach((l) => { l(msg.method, msg.params); });
  };
  ws.onerror = () => { reject(new Error('cannot connect to Chrome DevTools')); };
  ws.onopen = () => {
    resolve({
      send: (method, params = {}) => new Promise((ok, no) => {
        id += 1;
        const mine = id;
        const t = setTimeout(() => { calls.delete(mine); no(new Error(`${method} did not answer (a blocking dialog?)`)); }, WAIT_MS);
        calls.set(mine, { ok: (r) => { clearTimeout(t); ok(r); }, no: (e) => { clearTimeout(t); no(e); } });
        ws.send(JSON.stringify({ id: mine, method, params }));
      }),
      on: (l) => { listeners.push(l); },
      close: () => { ws.close(); },
    });
  };
});

const main = async () => {
  const srv = await fakeRide.listen({ dir, script });
  const base = `http://127.0.0.1:${srv.port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-ws-smoke-'));
  console.log(`serving ${dir} at ${base}`);
  const cp = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', '--remote-allow-origins=*', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const problems = [];
  let cdp;
  let err = '';
  cp.stderr.on('data', (x) => { err += x; });
  // Settles once, when Chrome has ended or could not be started.
  const exited = new Promise((r) => {
    cp.once('error', (e) => { err += `cannot run ${chrome}: ${e.message}\n`; r(); });
    cp.once('close', () => { r(); });
  });
  const running = () => cp.exitCode === null && cp.signalCode === null && cp.pid !== undefined;
  const cleanup = async () => {
    if (cdp) cdp.close();
    if (running()) {
      cp.kill();
      const t = setTimeout(() => { if (running()) cp.kill('SIGKILL'); }, 5000);
      await exited;
      clearTimeout(t);
    }
    await srv.close();
    fs.rmSync(profile, {
      recursive: true, force: true, maxRetries: 10, retryDelay: 100,
    });
  };

  try {
    const wsUrl = await new Promise((ok, no) => {
      const t = setTimeout(() => { no(new Error(`Chrome did not announce DevTools\n${err}`)); }, WAIT_MS);
      const look = () => {
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
        if (m) { clearTimeout(t); ok(m[1]); }
      };
      cp.stderr.on('data', look);
      exited.then(() => { clearTimeout(t); no(new Error(`Chrome ended before DevTools was available\n${err}`)); });
      look();
    });
    const { port } = new URL(wsUrl);
    let page;
    for (let end = Date.now() + WAIT_MS; !page; await sleep(50)) {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page');
      if (!page && Date.now() > end) throw new Error('Chrome has no page target');
    }
    cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on((method, p) => {
      if (method === 'Runtime.exceptionThrown') {
        const d = p.exceptionDetails;
        problems.push(`uncaught: ${(d.exception && d.exception.description) || d.text}`);
      } else if (method === 'Runtime.consoleAPICalled' && p.type === 'error') {
        problems.push(`console.error: ${p.args.map((a) => a.value || a.description).join(' ')}`);
      }
    });
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    const evaluate = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.text} ${(r.exceptionDetails.exception || {}).description || ''}`);
      return r.result.value;
    };
    // Polls `expression` until it is truthy; returns its value.
    const until = async (what, expression, ms = WAIT_MS) => {
      const end = Date.now() + ms;
      let last;
      for (;;) {
        try { last = await evaluate(expression); if (last) return last; } catch (e) { last = e.message; }
        if (Date.now() > end) throw new Error(`timed out waiting for ${what} (last: ${last})`);
        await sleep(50);
      }
    };
    const key = async (k, code, vk, modifiers, text) => {
      const common = {
        key: k, code, windowsVirtualKeyCode: vk, modifiers,
      };
      await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...common });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
    };
    const enter = (modifiers = 0) => key('Enter', 'Enter', 13, modifiers, '\r');
    const sessionText = '(D.ide.wins[0].me.getValue())';
    const step = (s) => { console.log(`ok: ${s}`); };

    // Each connection greets the page the same way: wait for the prompt.
    const connected = (what) => until(what, 'D.ide && D.ide.connected && D.ide.promptType === 1 && !!D.ide.wins[0]');

    await cdp.send('Page.navigate', { url: base });
    await connected('connection and session prompt');
    await srv.waitFor((m) => m.command === 'Connect');
    await until('banner in session', `${sessionText}.includes("Fake Dyalog APL")`);
    step('handshake, identification and session prompt');

    // Execute a line typed into the session.
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: '1+1' });
    await enter();
    const ex = await srv.waitFor((m) => m.command === 'Execute');
    if (ex.payload.text !== '      1+1\n') throw new Error(`Execute sent ${JSON.stringify(ex.payload.text)}`);
    await until('result in session', `${sessionText}.includes("canned result 2")`);
    step('executed a line and saw the canned result');

    // Open an editor from the session (Shift+Enter on a name), edit and save.
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: 'foo' });
    await enter(8);
    await srv.waitFor((m) => m.command === 'Edit' && m.payload.text === '      foo');
    await until('editor text', 'D.ide.wins[1] && D.ide.wins[1].me.getValue() === "r←foo x\\nr←x+41"');
    step('opened an editor and saw its text');
    await evaluate('D.ide.wins[1].me.focus()');
    await cdp.send('Input.insertText', { text: '⍝ ' });
    const edited = await evaluate('D.ide.wins[1].me.getValue()');
    await key('Escape', 'Escape', 27, 0);
    const sv = await srv.waitFor((m) => m.command === 'SaveChanges');
    if (sv.payload.win !== 1 || sv.payload.text.join('\n') !== edited) {
      throw new Error(`SaveChanges sent ${JSON.stringify(sv.payload)}, expected the edited text ${JSON.stringify(edited)}`);
    }
    await srv.waitFor((m) => m.command === 'CloseWindow' && m.payload.win === 1);
    await until('editor closed', '!D.ide.wins[1]');
    step('saved the edit and closed the editor');

    // A preference persists in localStorage across a reload.
    const before = await evaluate('D.prf.indent()');
    const next = before === 2 ? 3 : 2;
    await evaluate(`D.prf.indent(${next})`);
    const stored = await evaluate('JSON.stringify(Object.keys(localStorage))');
    await until('preference in localStorage', `Object.keys(localStorage).some((k) => localStorage[k] === ${JSON.stringify(`${next}`)} && /indent/.test(k))`);
    const mark = srv.received.length;
    // A connected page treats leaving as ending the session and closes its
    // tab (src/init.js); drop that handler so the reload is only a reload.
    await evaluate('window.onbeforeunload = null');
    await cdp.send('Page.reload');
    await srv.waitFor((m) => m.command === 'Connect' && srv.received.indexOf(m) >= mark);
    await connected('session prompt after the reload');
    const after = await evaluate('D.prf.indent()');
    if (after !== next) throw new Error(`indent was ${after} after the reload, expected ${next} (localStorage keys ${stored})`);
    step('preference survived a reload');
  } catch (e) {
    problems.push(e.message);
  }
  if (problems.length) console.error(JSON.stringify(srv.received.map((m) => [m.command, m.payload])).slice(-1500));
  srv.notServed.forEach((p) => { problems.push(`not served: ${p}`); });
  await cleanup();
  problems.forEach((p) => { console.error(p); });
  console.log(`${srv.received.length} protocol message(s) received: ${problems.length ? 'FAIL' : 'ok'}`);
  process.exit(problems.length ? 1 : 0);
};

main().catch((e) => { console.error(e.message); process.exit(1); });
