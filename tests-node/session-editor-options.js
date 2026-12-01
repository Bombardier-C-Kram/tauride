// npm run test:unit
// The options src/se.js gives the session's Monaco editor.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function sessionOptions() {
  let options;
  const stop = new Error('created');
  const prf = new Proxy({}, { get: () => () => 0 });
  const D = { prf, zoom2fs: new Proxy({}, { get: () => 12 }), createContextMenu() {} };
  const context = vm.createContext({
    D,
    document: { createElement: () => ({}) },
    $: () => ({}),
    monaco: { editor: { create(_, o) { options = o; throw stop; } } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/se.js'), 'utf8'), context);
  assert.throws(() => new D.Se({}), (e) => e === stop);
  return options;
}

test('the session pins no sticky lines under the language bar', () => {
  assert.deepEqual({ ...sessionOptions().stickyScroll }, { enabled: false });
});
