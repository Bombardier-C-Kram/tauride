// npm run test:unit
// The connection page's pure parts (src/cn_core.js): message framing, the TLS
// server-name check, favourites validation and persistence, preset favourites.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/cn_core');

const collect = (decoder, chunks) => {
  const got = [];
  const bad = [];
  chunks.forEach((c) => decoder.push(c, (m) => { got.push(m); }, () => bad.push(1)));
  return { got, bad };
};

test('encode prefixes the total length and RIDE', () => {
  const b = core.encode('hello');
  assert.equal(b.readInt32BE(0), 13);
  assert.equal(b.toString('latin1', 4, 8), 'RIDE');
  assert.equal(b.toString('utf8', 8), 'hello');
});

test('encode counts bytes, not characters', () => {
  const b = core.encode('⍴');
  assert.equal(b.length, 8 + 3);
  assert.equal(b.readInt32BE(0), 11);
});

test('decoder reads one message per chunk', () => {
  const { got } = collect(core.createDecoder(), [core.encode('a'), core.encode('["B",{}]')]);
  assert.deepEqual(got, ['a', '["B",{}]']);
});

test('decoder splits coalesced messages', () => {
  const { got } = collect(core.createDecoder(), [Buffer.concat(['x', 'yy', '⍴'].map(core.encode))]);
  assert.deepEqual(got, ['x', 'yy', '⍴']);
});

test('decoder joins a message split at every byte boundary', () => {
  const b = Buffer.concat([core.encode('first'), core.encode('second')]);
  for (let cut = 1; cut < b.length; cut++) {
    const { got } = collect(core.createDecoder(), [b.subarray(0, cut), b.subarray(cut)]);
    assert.deepEqual(got, ['first', 'second'], `cut at ${cut}`);
  }
});

test('decoder waits inside the 4-byte length prefix', () => {
  const d = core.createDecoder();
  const b = core.encode('abc');
  const { got } = collect(d, [b.subarray(0, 2)]);
  assert.deepEqual(got, []);
  assert.equal(d.pending(), 2);
  assert.deepEqual(collect(d, [b.subarray(2)]).got, ['abc']);
  assert.equal(d.pending(), 0);
});

test('decoder grows its buffer for a message larger than it and reports the resize', () => {
  const logs = [];
  const d = core.createDecoder({ size: 16, log: (m) => logs.push(m) });
  const big = 'z'.repeat(100);
  assert.deepEqual(collect(d, [core.encode(big)]).got, [big]);
  assert.deepEqual(logs, ['resized recv buffer to 128']);
});

test('decoder compacts rather than grows when the tail has no room', () => {
  const logs = [];
  const d = core.createDecoder({ size: 40, log: (m) => logs.push(m) });
  const m = core.encode('0123456789'); // 18 bytes
  const { got } = collect(d, [m, m, m, m, m]);
  assert.equal(got.length, 5);
  assert.deepEqual(logs, []);
});

test('decoder survives a long stream of mixed chunk sizes', () => {
  const msgs = Array.from({ length: 200 }, (_, i) => `msg${i}${'q'.repeat(i % 37)}`);
  const stream = Buffer.concat(msgs.map(core.encode));
  const chunks = [];
  let n = 1;
  for (let i = 0; i < stream.length;) {
    chunks.push(stream.subarray(i, i + n));
    i += n;
    n = ((n * 7 + 3) % 61) + 1;
  }
  assert.deepEqual(collect(core.createDecoder({ size: 64 }), chunks).got, msgs);
});

test('decoder reports a length too small for a header and keeps it unread', () => {
  const b = Buffer.alloc(8);
  b.writeInt32BE(8, 0);
  const d = core.createDecoder();
  const { got, bad } = collect(d, [b]);
  assert.deepEqual(got, []);
  assert.equal(bad.length, 1);
  assert.equal(d.pending(), 8);
});

test('decoder stops a chunk when the handler returns false, keeping the rest', () => {
  const d = core.createDecoder();
  const seen = [];
  d.push(Buffer.concat(['a', 'stop', 'c'].map(core.encode)), (m) => { seen.push(m); return m !== 'stop'; });
  assert.deepEqual(seen, ['a', 'stop']);
  assert.equal(d.pending(), core.encode('c').length);
});

test('subjectMismatch is silent unless the favourite asks for the check', () => {
  const cert = { subject: { CN: 'other' } };
  assert.equal(core.subjectMismatch({ host: 'h' }, cert), null);
  assert.equal(core.subjectMismatch({ host: 'h', subj: 0 }, cert), null);
});

test('subjectMismatch accepts the exact common name and names both sides on mismatch', () => {
  assert.equal(core.subjectMismatch({ host: 'h', subj: 1 }, { subject: { CN: 'h' } }), null);
  assert.equal(
    core.subjectMismatch({ host: 'h', subj: 1 }, { subject: { CN: 'evil' } }),
    'Wrong server certificate name. Expected:"h", actual:"evil"',
  );
  assert.match(core.subjectMismatch({ host: 'H', subj: 1 }, { subject: { CN: 'h' } }), /Expected:"H", actual:"h"/);
});

test('subjectMismatch quotes a missing CN as undefined rather than throwing', () => {
  assert.equal(
    core.subjectMismatch({ host: 'h', subj: 1 }, { subject: {} }),
    'Wrong server certificate name. Expected:"h", actual:undefined',
  );
});

test('trunc cuts long text to the limit with an ellipsis', () => {
  assert.equal(core.trunc('abc'), 'abc');
  assert.equal(core.trunc('a'.repeat(1000)).length, 1000);
  const t = core.trunc('a'.repeat(1001));
  assert.equal(t.length, 1000);
  assert.ok(t.endsWith('...'));
  assert.equal(core.trunc('abcdefgh', 5), 'ab...');
});

test('shEsc single-quotes and escapes embedded quotes', () => {
  assert.equal(core.shEsc('/usr/bin/dyalog'), "'/usr/bin/dyalog'");
  assert.equal(core.shEsc("it's"), "'it'\\''s'");
});

test('favText falls back to unnamed', () => {
  assert.equal(core.favText({ name: 'prod' }), 'prod');
  assert.equal(core.favText({}), 'unnamed');
  assert.equal(core.favText({ name: '' }), 'unnamed');
});

test('duplicates lists each repeated name once per extra occurrence', () => {
  assert.deepEqual(core.duplicates(['a', 'b', 'c']), []);
  assert.deepEqual(core.duplicates(['a', 'b', 'a', 'a', 'b']), ['a', 'a', 'b']);
});

test('duplicatesMessage pluralises', () => {
  assert.equal(core.duplicatesMessage(['a']), 'The following name is duplicated:\na');
  assert.equal(core.duplicatesMessage(['a', 'b']), 'The following names are duplicated:\na\nb');
});

test('favourites round-trip through the file as an ordered JSON array', () => {
  const favs = [{
    type: 'connect', name: 'x', host: 'h', port: 4502,
  }, { type: 'start', exe: '/d', preset: true }];
  const text = core.serializeConns(favs);
  assert.equal(text, JSON.stringify(favs));
  assert.deepEqual(core.parseConns(text), favs);
  assert.deepEqual(core.parseConns(Buffer.from(text)), favs);
});

test('parseConns rejects invalid JSON and non-array content', () => {
  assert.throws(() => core.parseConns('{'), SyntaxError);
  assert.throws(() => core.parseConns('{"a":1}'), /array/);
  assert.throws(() => core.parseConns('null'), /array/);
  assert.deepEqual(core.parseConns('[]'), []);
});

test('newPresets offers supported interpreters that have no favourite and were never offered', () => {
  const ints = [
    { name: 'A', exe: '/a', supported: true },
    { name: 'B', exe: '/b', supported: false },
    { name: 'C', exe: '/c', supported: true },
    { name: 'D', exe: '/d', supported: true },
  ];
  const conns = [{ preset: true, exe: '/c' }, { exe: '/d' }]; // /d is a user favourite, not a preset
  const created = ['/z'];
  assert.deepEqual(core.newPresets(ints, conns, created), [
    {
      name: 'A', type: 'start', subtype: 'raw', exe: '/a', preset: true,
    },
    {
      name: 'D', type: 'start', subtype: 'raw', exe: '/d', preset: true,
    },
  ]);
  assert.deepEqual(core.newPresets(ints, conns, ['/a', '/d']), []);
});

test('usesTls follows the form subtype, and legacy ssl:true favourites keep TLS', () => {
  assert.equal(core.usesTls({ type: 'connect', subtype: 'ssl' }), true);
  assert.equal(core.usesTls({ subtype: 'ssl' }), true);
  assert.equal(core.usesTls({ type: 'connect', subtype: 'raw' }), false);
  assert.equal(core.usesTls({ type: 'connect', subtype: 'ssh' }), false);
  assert.equal(core.usesTls({ type: 'connect' }), false);
  assert.equal(core.usesTls({ ssl: true }), true, 'legacy favourite without subtype');
  assert.equal(core.usesTls({ type: 'connect', ssl: true }), true);
  assert.equal(core.usesTls({ type: 'connect', subtype: 'raw', ssl: true }), false, 'explicit subtype wins');
  assert.equal(core.usesTls({ type: 'listen', subtype: 'ssl', ssl: true }), false);
  assert.equal(core.usesTls({ type: 'start', ssl: true }), false);
});

test('upgradeLegacy gives ssl:true favourites without a subtype the ssl subtype', () => {
  assert.deepEqual(core.upgradeLegacy({ name: 'a', ssl: true }), { name: 'a', ssl: true, subtype: 'ssl' });
  const raw = { name: 'b', subtype: 'raw', ssl: true };
  assert.equal(core.upgradeLegacy(raw), raw);
  const plain = { name: 'c' };
  assert.equal(core.upgradeLegacy(plain), plain);
  const listen = { type: 'listen', ssl: true };
  assert.equal(core.upgradeLegacy(listen), listen);
});
