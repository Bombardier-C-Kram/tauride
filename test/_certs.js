// X.509 certificates for TLS tests, generated at test time with Node's crypto
// alone (no openssl binary, so the same on every platform). ECDSA P-256,
// SHA-256, DER built by hand for the few fields a TLS peer checks.
// DER encodes lengths and OID arcs in bit fields, hence the bitwise operators.
/* eslint-disable no-bitwise */
const crypto = require('node:crypto');

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  let length;
  if (body.length < 0x80) length = Buffer.from([body.length]);
  else {
    const bytes = [];
    for (let n = body.length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
    length = Buffer.from([0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([Buffer.from([tag]), length, body]);
};
const seq = (...p) => der(0x30, ...p);
const set = (...p) => der(0x31, ...p);
const integer = (buf) => der(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const octets = (buf) => der(0x04, buf);
const utf8 = (text) => der(0x0c, Buffer.from(text, 'utf8'));
const bool = (v) => der(0x01, Buffer.from([v ? 0xff : 0]));
const base128 = (n) => {
  const out = [n & 0x7f];
  for (let v = n >> 7; v > 0; v >>= 7) out.unshift(0x80 | (v & 0x7f));
  return out;
};
const oid = (text) => {
  const n = text.split('.').map(Number);
  return der(0x06, Buffer.from([40 * n[0] + n[1], ...n.slice(2).flatMap(base128)]));
};
const utcTime = (date) => {
  const digits = date.toISOString().slice(2, 19).replace(/[-:T]/g, '');
  return der(0x17, Buffer.from(`${digits}Z`));
};

const OID = {
  ecdsaSha256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  basicConstraints: '2.5.29.19',
  subjectAltName: '2.5.29.17',
};
const name = (cn) => seq(set(seq(oid(OID.commonName), utf8(cn))));
const extension = (id, critical, value) => seq(
  oid(id),
  ...(critical ? [bool(true)] : []),
  octets(value),
);
const isIPv4 = (s) => /^\d+\.\d+\.\d+\.\d+$/.test(s);
// GeneralName: iPAddress [7] or dNSName [2].
const generalName = (s) => (isIPv4(s)
  ? der(0x87, Buffer.from(s.split('.').map(Number)))
  : der(0x82, Buffer.from(s)));

const pem = (label, buffer) => {
  const lines = buffer.toString('base64').replace(/.{1,64}/g, '$&\n');
  return `-----BEGIN ${label}-----\n${lines}-----END ${label}-----\n`;
};

// Returns { cert, key, der, subject } where cert and key are PEM text. With
// `issuer` (a result of this function) the certificate is signed by it, else
// it is self-signed. `ca` marks a certificate authority. `sans` are the DNS
// names and IP addresses the certificate is valid for.
function makeCertificate({
  cn, issuer, ca = false, sans = [], days = 30, expired = false,
}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const signingKey = issuer ? crypto.createPrivateKey(issuer.key) : privateKey;
  const day = 86400000;
  const notBefore = new Date(Date.now() - (expired ? 2 * days : 1) * day);
  const notAfter = new Date(Date.now() + (expired ? -days : days) * day);
  const alg = seq(oid(OID.ecdsaSha256));
  const names = sans.map(generalName);
  const extensions = [
    extension(OID.basicConstraints, true, seq(...(ca ? [bool(true)] : []))),
    ...(names.length ? [extension(OID.subjectAltName, false, seq(...names))] : []),
  ];
  const serial = crypto.randomBytes(8);
  serial[0] &= 0x7f;
  serial[0] |= 0x01;
  const tbs = seq(
    der(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    alg,
    issuer ? name(issuer.subject) : name(cn),
    seq(utcTime(notBefore), utcTime(notAfter)),
    name(cn),
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(...extensions)),
  );
  const signature = crypto.sign('sha256', tbs, signingKey);
  const cert = seq(tbs, alg, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  return {
    cert: pem('CERTIFICATE', cert),
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    der: cert,
    subject: cn,
  };
}

module.exports = { makeCertificate };
