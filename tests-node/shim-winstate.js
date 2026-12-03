// npm run test:unit
// The shim's winstate global (tauri/shim.js) against a stand-in for the sync
// bridge that holds the main process's copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function winstateShim(initial) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'tauri', 'shim.js'), 'utf8');
  const stored = JSON.parse(JSON.stringify(initial));
  const writes = [];
  const sync = (route, body) => {
    if (route === 'winstate/get') return JSON.parse(JSON.stringify(stored));
    if (route === 'winstate/set') {
      writes.push(JSON.parse(JSON.stringify(body)));
      stored[body.key] = JSON.parse(JSON.stringify(body.value));
      return null;
    }
    throw new Error(`unexpected route ${route}`);
  };
  const context = vm.createContext({ sync });
  const start = text.indexOf('  const winstateEntry =');
  const end = text.indexOf('  const messageText =');
  const winstate = vm.runInContext(`${text.slice(start, end)}; winstate`, context);
  return { winstate, stored, writes };
}

test('a field set on a winstate entry reaches the stored copy', () => {
  const s = winstateShim({ launchWin: { width: 400, expandedWidth: 900, expanded: true }, theme: 'light' });
  s.winstate.launchWin.expanded = false;
  assert.deepEqual(s.stored.launchWin, { width: 400, expandedWidth: 900, expanded: false });
  s.winstate.launchWin.width = 420;
  assert.equal(s.winstate.launchWin.width, 420);
  assert.equal(s.winstate.launchWin.expanded, false);
  assert.equal(s.writes.length, 2);
});

test('top-level values are read and written as before', () => {
  const s = winstateShim({ theme: 'light' });
  assert.equal(s.winstate.theme, 'light');
  s.winstate.theme = 'dark';
  assert.deepEqual(s.writes, [{ key: 'theme', value: 'dark' }]);
  assert.equal(s.winstate.theme, 'dark');
  assert.equal(s.winstate.missing, undefined);
  assert.equal('theme' in s.winstate, true);
});
