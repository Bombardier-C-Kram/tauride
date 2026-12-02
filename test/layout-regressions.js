const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { initialModel, apply } = require('./_layout');
const { perform } = require('./_layout_driver');

// Saving the position of the floating window with editWinsRememberPos on assigns into the
// object that D.prf.editWins() returns while the preference holds its default, and that
// object is the one getDefault() returns.
test.failing('#TBD saving a remembered window position overwrites editWins.getDefault()', async t => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  const c = app.client;
  await c.execute(() => { D.prf.indentOnOpen(0); D.prf.floating(1); D.prf.floatSingle(1); D.prf.editWinsRememberPos(1); });
  const before = await c.execute(() => JSON.stringify(D.prf.editWins.getDefault()));
  let m = initialModel({ floating: 1, floatSingle: 1, editWinsRememberPos: 1 });
  const open = { type: 'openEditor', name: 'Rem1' };
  await perform(app, m, open);
  m = apply(m, open);
  const label = await c.execute(() => D.wm.get(D.pwins[0].bwId).label);
  await c.switchToWindow(label);
  try { await c.setWindowRect(300, 250, 700, 500); } finally { await c.switchToWindow('main'); }
  await perform(app, m, { type: 'close', id: m.panes[0].id, via: 'EP' });
  await c.waitUntil(() => c.execute(() => D.prf.editWins().width === 700), { timeout: 10000, interval: 100 });
  t.is(await c.execute(() => JSON.stringify(D.prf.editWins.getDefault())), before);
});

const { settle } = require('./_layout_driver');
const { check } = require('./_layout');

const run = async (t, prefs, actions) => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  const c = app.client;
  await c.execute((p) => { D.prf.indentOnOpen(0); for (const k of Object.keys(p)) D.prf[k](p[k]); }, { floatSingle: 0, ...prefs });
  let m = initialModel(prefs);
  let messages = [];
  for (const action of actions) {
    await perform(app, m, action);
    m = apply(m, action);
    messages = check(await settle(app), m, null);
  }
  return messages;
};

test.failing('#TBD a docked tracer opening while the session is maximised resizes the session pane', async t => {
  t.deepEqual(await run(t, { wse: 1, dbg: 1 }, [
    { type: 'openTracer' }, { type: 'close', via: 'CAW' }, { type: 'maximise', id: 'session' },
    { type: 'resize', target: 'main', width: 811, height: 616 }, { type: 'openTracer' },
  ]), []);
});

test.failing('#TBD closing the docked tracer while the session is maximised leaves the session at its old size', async t => {
  t.deepEqual(await run(t, { wse: 1 }, [
    { type: 'openTracer' }, { type: 'maximise', id: 'session' }, { type: 'close', via: 'CAW' },
  ]), []);
});
