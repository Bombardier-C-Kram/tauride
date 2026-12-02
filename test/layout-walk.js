const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { initialModel, apply, check } = require('./_layout');
const { perform, settle, sessionCheck } = require('./_layout_driver');

test('smoke: each action type passes the checks', async t => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  let m = initialModel();
  let prev = null;
  const steps = [
    () => ({ type: 'openEditor', name: 'Docked1' }),
    () => ({ type: 'openTracer' }),
    () => ({ type: 'maximise', id: m.panes[0].id }),
    () => ({ type: 'restore' }),
    () => ({ type: 'resize', target: 'main', width: 1100, height: 760 }),
    () => ({ type: 'togglePref', name: 'wse' }),
    () => ({ type: 'togglePref', name: 'wse' }),
    () => ({ type: 'focus', id: 'session' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'EP' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'QT' }),
    () => ({ type: 'togglePref', name: 'floating' }),
    () => ({ type: 'openEditor', name: 'Float1' }),
    () => ({ type: 'resize', target: m.panes[0].id, width: 700, height: 500 }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'button' }),
    () => ({ type: 'openEditor', name: 'Float2' }),
    () => ({ type: 'openEditor', name: 'Float3' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'CAW' }),
    () => ({ type: 'togglePref', name: 'floating' }),
    () => ({ type: 'reconnect' }),
  ];
  for (const make of steps) {
    const action = make();
    await perform(app, m, action);
    const next = apply(m, action);
    const snap = await settle(app);
    t.deepEqual(check(snap, next, prev), [], JSON.stringify(action));
    t.deepEqual(await sessionCheck(app, next), [], `session after ${JSON.stringify(action)}`);
    m = next;
    prev = snap;
  }
});

test('a modified editor closed by its button reports the Save? dialog', async t => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  let m = initialModel();
  await perform(app, m, { type: 'openEditor', name: 'Dirty1' });
  m = apply(m, { type: 'openEditor', name: 'Dirty1' });
  await app.client.execute(() => { const w = D.ide.wins[Object.keys(D.ide.wins).find(k => +k)]; w.me.setValue(`${w.me.getValue()}\n⍝ edited`); });
  await t.throwsAsync(perform(app, m, { type: 'close', id: m.panes[0].id, via: 'button' }),
    { message: /Unexpected dialog: Save\?/ });
});
