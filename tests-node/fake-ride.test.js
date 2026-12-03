/* eslint-disable no-await-in-loop, max-len, no-bitwise, no-restricted-syntax */
/* global BigInt */
const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const fakeRide = require('../tools/fake-ride');
const script = require('../tools/fake-ride-script');

const open = (port) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const got = [];
  const waiters = [];
  ws.onmessage = (m) => {
    got.push(m.data);
    waiters.splice(0).forEach((w) => w());
  };
  ws.onerror = () => reject(new Error('cannot connect'));
  ws.onopen = () => resolve({
    ws,
    got,
    next: async (n) => { while (got.length < n) await new Promise((r) => { waiters.push(r); }); return got[n - 1]; },
  });
});

// A masked client frame, as a browser sends it.
const clientFrame = (text, op = 1) => {
  const body = Buffer.from(text, 'utf8');
  let head;
  if (body.length < 126) head = Buffer.from([0x80 | op, 0x80 | body.length]);
  else if (body.length < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 0x80 | 126; head.writeUInt16BE(body.length, 2); } else { head = Buffer.alloc(10); head[0] = 0x80 | op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(body.length), 2); }
  const mask = Buffer.from([1, 2, 3, 4]);
  const masked = Buffer.from(body);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
  return Buffer.concat([head, mask, masked]);
};

test('fake RIDE server answers the handshake and scripted commands', async () => {
  const srv = await fakeRide.listen({ dir: os.tmpdir(), script });
  const c = await open(srv.port);
  try {
    c.ws.send('SupportedProtocols=2');
    assert.strictEqual(await c.next(1), 'SupportedProtocols=2');
    c.ws.send('UsingProtocol=2');
    assert.strictEqual(await c.next(2), 'UsingProtocol=2');
    c.ws.send('["Identify",{"apiVersion":1,"identity":1}]');
    assert.strictEqual(JSON.parse(await c.next(3))[0], 'Identify');
    c.ws.send(JSON.stringify(['Execute', { trace: 0, text: '      1+1\n' }]));
    const [name, payload] = JSON.parse(await c.next(4));
    assert.strictEqual(name, 'AppendSessionOutput');
    assert.strictEqual(payload.result, 'canned result 2\n');
    assert.deepStrictEqual(JSON.parse(await c.next(5)), ['SetPromptType', { type: 1 }]);
    assert.deepStrictEqual(srv.received.map((m) => m.command), ['Identify', 'Execute']);
  } finally {
    c.ws.close();
    await srv.close();
  }
});

test('a message no rule matches gets no reply', () => {
  assert.deepStrictEqual(fakeRide.repliesFor(script, 'Execute', { text: 'other\n' }), []);
  assert.deepStrictEqual(fakeRide.repliesFor(script, 'Nope', {}), []);
});

test('the server receives frames of every length encoding', async () => {
  const srv = await fakeRide.listen({ dir: os.tmpdir(), script });
  const c = await open(srv.port);
  try {
    // 7-bit, 16-bit (126..65535) and 64-bit (>= 65536) payload lengths.
    for (const n of [10, 200, 70000]) {
      c.ws.send(JSON.stringify(['Echo', { text: 'x'.repeat(n) }]));
      await srv.waitFor((m) => m.command === 'Echo' && m.payload.text.length === n, 2000);
    }
  } finally {
    c.ws.close();
    await srv.close();
  }
});

test('textFrame encodes each length class and the client reads it back', async () => {
  const lens = [10, 200, 70000];
  const srv = await fakeRide.listen({
    dir: os.tmpdir(),
    script: {
      handshake: {},
      rules: [{ on: 'Echo', reply: lens.map((n) => ['Big', { text: 'y'.repeat(n) }]) }],
    },
  });
  const c = await open(srv.port);
  try {
    c.ws.send('["Echo",{}]');
    for (let i = 0; i < lens.length; i++) {
      const [, p] = JSON.parse(await c.next(i + 1));
      assert.strictEqual(p.text, 'y'.repeat(lens[i]));
    }
  } finally {
    c.ws.close();
    await srv.close();
  }
  const f = fakeRide.textFrame('a'.repeat(200));
  assert.deepStrictEqual([f[0], f[1], f.readUInt16BE(2)], [0x81, 126, 200]);
  const g = fakeRide.textFrame('a'.repeat(70000));
  assert.deepStrictEqual([g[0], g[1], Number(g.readBigUInt64BE(2))], [0x81, 127, 70000]);
});

test('parseFrames handles split chunks and several frames in one chunk', () => {
  const a = clientFrame('first');
  const b = clientFrame('x'.repeat(200));
  const c = clientFrame('y'.repeat(70000));
  const all = Buffer.concat([a, b, c]);
  const whole = fakeRide.parseFrames(all);
  assert.deepStrictEqual(whole.frames.map((f) => f.data.length), [5, 200, 70000]);
  assert.strictEqual(whole.rest.length, 0);
  // Feeding the bytes in 1000-byte pieces yields the same frames.
  let pending = Buffer.alloc(0);
  const lens = [];
  for (let o = 0; o < all.length; o += 1000) {
    const r = fakeRide.parseFrames(Buffer.concat([pending, all.subarray(o, o + 1000)]));
    pending = r.rest;
    r.frames.forEach((f) => lens.push(f.data.length));
  }
  assert.deepStrictEqual(lens, [5, 200, 70000]);
  assert.strictEqual(pending.length, 0);
  // An incomplete frame stays in `rest`.
  const part = fakeRide.parseFrames(a.subarray(0, 4));
  assert.strictEqual(part.frames.length, 0);
  assert.strictEqual(part.rest.length, 4);
});
