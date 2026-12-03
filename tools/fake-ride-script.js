// What the fake RIDE server (fake-ride.js) answers. Data only.
//
// handshake: plain-text line from the page -> line sent back.
// rules: on a message named `on` whose payload contains `match`, send each
//   [command, payload] of `reply`, in order. The first matching rule wins; a
//   message no rule matches gets no reply.
module.exports = {
  handshake: {
    'SupportedProtocols=2': 'SupportedProtocols=2',
    'UsingProtocol=2': 'UsingProtocol=2',
  },
  rules: [
    {
      on: 'Identify',
      reply: [['Identify', {
        apiVersion: 1, arch: 'Unicode/Linux/64/Debug', version: '19.0.50000', platform: 'Linux', pid: 4242, uid: 1000, ride: 1,
      }]],
    },
    {
      on: 'Connect',
      reply: [
        ['UpdateDisplayName', { displayName: 'CLEAR WS' }],
        ['AppendSessionOutput', { result: 'Fake Dyalog APL\n', type: 14, group: 0 }],
        ['SetPromptType', { type: 1 }],
      ],
    },
    {
      on: 'Execute',
      match: { text: '      1+1\n' },
      reply: [
        ['AppendSessionOutput', { result: 'canned result 2\n', type: 11, group: 0 }],
        ['SetPromptType', { type: 1 }],
      ],
    },
    {
      on: 'Edit',
      match: { text: '      foo' },
      reply: [['OpenWindow', {
        token: 1,
        name: 'foo',
        filename: '',
        text: ['r←foo x', 'r←x+41'],
        currentRow: 0,
        currentColumn: 0,
        entityType: 1,
        offset: 0,
        debugger: 0,
        readOnly: 0,
        stop: [],
        trace: [],
        monitor: [],
        tid: 0,
        line: 0,
        start: 0,
        end: 0,
        size: 0,
      }]],
    },
    {
      on: 'SaveChanges',
      match: { win: 1 },
      reply: [['ReplySaveChanges', { win: 1, err: 0 }]],
    },
    {
      on: 'CloseWindow',
      match: { win: 1 },
      reply: [['CloseWindow', { win: 1 }]],
    },
  ],
};
