/* eslint-disable no-bitwise, max-len */
/* global BigInt */
// A fake RIDE endpoint for browser-only Ride: one HTTP port serves a static
// directory and accepts a WebSocket upgrade, as an interpreter started with
// RIDE_INIT=HTTP:*:<port> does. It speaks the RIDE protocol 2 framing the
// page uses (src/init.js): the two plain-text handshake lines, then one JSON
// text frame `[command, payload]` per message. Replies come from a script
// (see fake-ride-script.js), not from code.
//
//   const srv = await fakeRide.listen({ dir, script });
//   srv.port; srv.received; srv.waitFor(predicate, ms); await srv.close();
//
// received holds every protocol message from the page, in order, as
// { command, payload }; handshake lines and replies are not recorded.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
};

// A server-to-client text frame. Servers do not mask.
const textFrame = (s) => {
  const body = Buffer.from(s, 'utf8');
  let head;
  if (body.length < 126) head = Buffer.from([0x81, body.length]);
  else if (body.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(body.length, 2); } else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(body.length), 2); }
  return Buffer.concat([head, body]);
};

// Splits `buf` into complete client frames: { frames: [{ op, data }], rest }.
// Client frames are always masked. Fragmented messages are not supported.
const parseFrames = (buf) => {
  const frames = [];
  let o = 0;
  for (;;) {
    if (buf.length - o < 2) break;
    const fin = buf[o] & 0x80;
    const op = buf[o] & 0x0f;
    let len = buf[o + 1] & 0x7f;
    let p = o + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p); p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      len = Number(buf.readBigUInt64BE(p)); p += 8;
    }
    if (!(buf[o + 1] & 0x80)) throw new Error('unmasked client frame');
    if (buf.length - p < 4 + len) break;
    if (!fin || op === 0) throw new Error('fragmented frames are not supported');
    const mask = buf.subarray(p, p + 4);
    const data = Buffer.from(buf.subarray(p + 4, p + 4 + len));
    for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
    frames.push({ op, data });
    o = p + 4 + len;
  }
  return { frames, rest: buf.subarray(o) };
};

// Whether every key of `want` is deeply equal in `have`.
const subset = (want, have) => Object.keys(want).every((k) => {
  const w = want[k];
  const h = have == null ? undefined : have[k];
  return w && typeof w === 'object' && !Array.isArray(w)
    ? subset(w, h) : JSON.stringify(w) === JSON.stringify(h);
});

// The reply for a message: the first rule naming its command whose `match`
// is a subset of its payload.
const repliesFor = (script, command, payload) => {
  const rule = script.rules.find((r) => r.on === command && subset(r.match || {}, payload));
  return rule ? rule.reply : [];
};

const listen = ({ dir: given, script, host = '127.0.0.1' }) => new Promise((resolve, reject) => {
  const dir = path.resolve(given);
  const received = [];
  const notServed = [];
  const sockets = new Set();
  const waiters = new Set();
  const check = () => { waiters.forEach((w) => w()); };

  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const f = path.join(dir, p === '/' ? 'index.html' : p);
    if (!f.startsWith(dir + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      notServed.push(p);
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });

  server.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => { sockets.delete(socket); });
    socket.on('error', () => {});
    const send = (s) => { socket.write(textFrame(s)); };
    let pending = Buffer.alloc(0);
    const onData = (chunk) => {
      let parsed;
      try { parsed = parseFrames(Buffer.concat([pending, chunk])); } catch (e) { socket.destroy(); return; }
      pending = parsed.rest;
      parsed.frames.forEach(({ op, data }) => {
        if (op === 8) { socket.end(Buffer.from([0x88, 0])); return; }
        if (op === 9) { socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data])); return; }
        if (op !== 1) return;
        const s = data.toString('utf8');
        if (s[0] !== '[') {
          const line = script.handshake[s];
          if (line) send(line);
          return;
        }
        let command;
        let payload;
        try { [command, payload] = JSON.parse(s); } catch (e) { socket.destroy(); return; }
        received.push({ command, payload });
        repliesFor(script, command, payload).forEach(([c, p]) => { send(JSON.stringify([c, p])); });
        check();
      });
    };
    socket.on('data', onData);
    if (head && head.length) onData(head);
  });

  server.on('error', reject);
  server.listen(0, host, () => {
    resolve({
      port: server.address().port,
      received,
      notServed,
      // Resolves with the first received message satisfying `pred`, or
      // rejects after `ms`.
      waitFor: (pred, ms = 10000) => new Promise((ok, no) => {
        const w = () => {
          const m = received.find(pred);
          if (m) { clearTimeout(t); waiters.delete(w); ok(m); } // eslint-disable-line no-use-before-define
        };
        const t = setTimeout(() => { waiters.delete(w); no(new Error('timed out waiting for a protocol message')); }, ms);
        waiters.add(w);
        w();
      }),
      close: () => new Promise((done) => {
        sockets.forEach((s) => { s.destroy(); });
        server.close(() => { done(); });
      }),
    });
  });
});

module.exports = {
  listen, parseFrames, textFrame, repliesFor,
};
