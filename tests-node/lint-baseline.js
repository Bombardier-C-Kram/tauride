const test = require('node:test');
const assert = require('node:assert/strict');
const { summarise, compare, count } = require('../tools/lint');

// summarise returns prototype-less maps; compare plain data.
const plain = (o) => JSON.parse(JSON.stringify(o));

const p = (file, rule, text) => ({ file, rule, text });
const base = summarise([
  p('src/a.js', 'semi', 'var x = 1'),
  p('src/a.js', 'semi', 'var x = 1'),
  p('src/a.js', 'no-var', 'var x = 1'),
]);

test('summarise counts identical lines per file and rule', () => {
  assert.deepEqual(plain(base), { 'src/a.js': { semi: { 'var x = 1': 2 }, 'no-var': { 'var x = 1': 1 } } });
  assert.equal(count(base), 3);
});

test('the unchanged tree has nothing added or removable', () => {
  assert.deepEqual(compare(base, base), { added: [], removable: [] });
});

test('a problem of a new rule, line text or file is added', () => {
  const extras = [p('src/a.js', 'eqeqeq', 'var x = 1'), p('src/a.js', 'semi', 'var y = 2'), p('src/b.js', 'semi', 'var x = 1')];
  extras.forEach((extra) => {
    const cur = summarise([p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'no-var', 'var x = 1'), extra]);
    const { added, removable } = compare(base, cur);
    assert.deepEqual(added, [{ ...extra, count: 1 }]);
    assert.deepEqual(removable, []);
  });
});

test('one more occurrence of a baselined line is added', () => {
  const cur = summarise([p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'no-var', 'var x = 1')]);
  assert.deepEqual(compare(base, cur).added, [{
    file: 'src/a.js', rule: 'semi', text: 'var x = 1', count: 1,
  }]);
});

test('a baselined problem that moves to another line number still passes', () => {
  // Line numbers are not part of the identity, so moving code changes nothing.
  assert.deepEqual(compare(base, summarise([
    p('src/a.js', 'no-var', 'var x = 1'), p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'semi', 'var x = 1'),
  ])), { added: [], removable: [] });
});

test('a fixed problem passes and is reported as removable', () => {
  const cur = summarise([p('src/a.js', 'semi', 'var x = 1'), p('src/a.js', 'no-var', 'var x = 1')]);
  const { added, removable } = compare(base, cur);
  assert.deepEqual(added, []);
  assert.deepEqual(removable, [{
    file: 'src/a.js', rule: 'semi', text: 'var x = 1', count: 1,
  }]);
  assert.deepEqual(compare(base, {}).removable.length, 2);
});

test('lines named like Object.prototype members are ordinary keys', () => {
  const names = ['constructor', 'toString', 'hasOwnProperty', '__proto__'];
  const cur = summarise(names.map((n) => p('src/a.js', 'semi', n)));
  assert.equal(count(cur), 4);
  assert.deepEqual(compare(plain(cur), cur), { added: [], removable: [] });
  // Parsed baseline JSON, where `__proto__` is an own property.
  const parsed = JSON.parse(JSON.stringify(cur));
  assert.deepEqual(compare(parsed, cur), { added: [], removable: [] });
  const { added } = compare({}, cur);
  assert.deepEqual(added.map((d) => d.text).sort(), [...names].sort());
  assert.deepEqual(compare(summarise([]), cur).added.length, 4);
});
