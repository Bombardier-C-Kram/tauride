/* eslint-disable no-await-in-loop, max-len */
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

test('fake RIDE server answers the handshake and scripted commands', async () => {
  const srv = await fakeRide.listen({ dir: os.tmpdir(), script });
  const c = await open(srv.port);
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
  // A large frame exercises the 16-bit length encoding in both directions.
  c.ws.send(JSON.stringify(['Execute', { trace: 0, text: 'x'.repeat(70000) }]));
  await srv.waitFor((m) => m.payload.text && m.payload.text.length === 70000, 2000);
  c.ws.close();
  await srv.close();
});

test('a message with no matching rule gets no reply', () => {
  assert.deepStrictEqual(fakeRide.repliesFor(script, 'Execute', { text: 'other\n' }), []);
  assert.deepStrictEqual(fakeRide.repliesFor(script, 'Nope', {}), []);
});
