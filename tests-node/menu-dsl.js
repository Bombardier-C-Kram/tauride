// npm run test:unit
// The menu description language (src/menu_dsl.js): conditions, nesting, item
// kinds, the PRF requirement and the fallback to the default menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const dsl = require('../src/menu_dsl');

const vars = {
  browser: false, local: true, mac: false, win: true, rp21: true, tauri: true, true: true,
};
const shape = (items) => items.map((x) => ({
  label: x[''], cmd: x.cmd, silex: x.silex, items: x.items && shape(x.items),
}));

test('lines nest by indentation and top-level items are always menus', () => {
  const items = dsl.parse('&File\n  Open =OWS\n  Sub\n    Deep =DP\n&Empty\n', vars);
  assert.deepEqual(shape(items), [
    {
      label: '&File',
      cmd: undefined,
      silex: undefined,
      items: [
        {
          label: 'Open', cmd: 'OWS', silex: undefined, items: undefined,
        },
        {
          label: 'Sub',
          cmd: undefined,
          silex: undefined,
          items: [
            {
              label: 'Deep', cmd: 'DP', silex: undefined, items: undefined,
            },
          ],
        },
      ],
    },
    {
      label: '&Empty', cmd: undefined, silex: undefined, items: [],
    },
  ]);
});

test('blank lines and # comments are skipped', () => {
  const items = dsl.parse('# heading\n\n  \n&A # trailing\n  B =BB\n# end', vars);
  assert.deepEqual(shape(items).map((x) => x.label), ['&A']);
  assert.equal(items[0].items[0][''], 'B');
});

test('an item with a false condition is omitted with its children', () => {
  const items = dsl.parse('&M\n  Keep\n  Drop {mac}\n    Child\n  After', vars);
  assert.deepEqual(items[0].items.map((x) => x['']), ['Keep', 'After']);
});

test('a top-level menu with a false condition is omitted', () => {
  const items = dsl.parse('&A {mac}\n  x\n&B\n  y', vars);
  assert.deepEqual(items.map((x) => x['']), ['&B']);
});

test('conditions combine variables with !, && and ||', () => {
  const t = (c, v = vars) => dsl.evalCondition(c, v);
  assert.equal(t('win'), true);
  assert.equal(t('mac'), false);
  assert.equal(t('!mac'), true);
  assert.equal(t('mac||win'), true);
  assert.equal(t('mac&&win'), false);
  assert.equal(t('win&&local'), true);
  assert.equal(t('!browser&&(mac||win)'), true);
  assert.equal(t('(mac||win)&&browser'), false);
  assert.equal(t('!(mac||win)'), false);
  assert.equal(t('mac||!mac&&win'), true);
});

test('an unknown variable is false and does not break the rest', () => {
  assert.equal(dsl.evalCondition('nothing', vars), false);
  assert.equal(dsl.evalCondition('nothing||win', vars), true);
});

test('every variable reads from the vars given', () => {
  ['browser', 'local', 'mac', 'win', 'rp21', 'tauri'].forEach((name) => {
    assert.equal(dsl.evalCondition(name, { ...vars, [name]: true }), true, name);
    assert.equal(dsl.evalCondition(name, { ...vars, [name]: false }), false, name);
  });
});

test('=CMD codes, URLs and SILEX expressions are recognised and reported to onItem', () => {
  const seen = [];
  const items = dsl.parse(
    "&M\n  A =ABC\n  Site =https://dyalog.com/x?y=1\n  S =SILEX(⎕SE.UCMD'box on')\n  Plain",
    vars,
    (h, info) => seen.push([h[''], info]),
  );
  assert.deepEqual(seen.map(([label]) => label), ['&M', 'A', 'Site', 'S', 'Plain']);
  assert.deepEqual(seen[1][1], { cmd: 'ABC', url: '', silex: null });
  assert.deepEqual(seen[2][1], { cmd: '', url: 'https://dyalog.com/x?y=1', silex: null });
  assert.deepEqual(seen[3][1], { cmd: '', url: '', silex: "⎕SE.UCMD'box on'" });
  assert.equal(items[0].items[0].cmd, 'ABC');
  assert.equal(items[0].items[2].silex, "⎕SE.UCMD'box on'");
  assert.equal(items[0].items[2].cmd, undefined);
  assert.equal(items[0].items[1].cmd, undefined);
});

test('a SILEX expression may contain #, braces and = and may carry a condition after it', () => {
  const [m] = dsl.parse("&M\n  Link =SILEX(⎕SE.Link.Create # '/tmp/{x}') {win}\n  Off =SILEX(1=1) {mac}", vars);
  assert.equal(m.items.length, 1);
  assert.equal(m.items[0].silex, "⎕SE.Link.Create # '/tmp/{x}'");
  assert.equal(m.items[0][''], 'Link');
});

test('item labels are trimmed and keep their access key marker', () => {
  const [m] = dsl.parse('&File   \n    &Open...      =OWS   ', vars);
  assert.equal(m[''], '&File');
  assert.equal(m.items[0][''], '&Open...');
});

test('onItem is called for omitted items, so a caller can attach behaviour to all', () => {
  const labels = [];
  dsl.parse('&M\n  A {mac}\n  B', vars, (h) => labels.push(h['']));
  assert.deepEqual(labels, ['&M', 'A', 'B']);
});

test('the real default-menu syntax parses: separators, conditions and nesting', () => {
  const [a] = dsl.parse('&A\n  x\n  -\n    {!mac}\n  y', vars);
  assert.equal(a.items.length, 3);
  assert.equal(a.items[1][''], '-');
});

test('hasCommand looks through nested items', () => {
  const items = dsl.parse('&A\n  B\n    C =PRF\n&D\n  E =QIT', vars);
  assert.equal(dsl.hasCommand(items, 'PRF'), true);
  assert.equal(dsl.hasCommand(items, 'QIT'), true);
  assert.equal(dsl.hasCommand(items, 'ABT'), false);
  assert.equal(dsl.hasCommand([], 'PRF'), false);
});

test('validate requires a parseable menu offering Preferences', () => {
  const parseText = (text) => dsl.parse(text, vars);
  assert.equal(dsl.validate('&A\n  Prefs =PRF', parseText), null);
  assert.deepEqual(dsl.validate('&A\n  Quit =QIT', parseText), {
    msg: 'Menu must contain the PRF (Preferences) command',
  });
  assert.deepEqual(dsl.validate('&A\n  Prefs =PRF {mac}', parseText), {
    msg: 'Menu must contain the PRF (Preferences) command',
  }, 'a Preferences item hidden by a condition does not count');
  assert.deepEqual(dsl.validate('', parseText), {
    msg: 'Menu must contain the PRF (Preferences) command',
  });
});

test('validate reports the message of a parser failure', () => {
  const boom = () => { throw new Error('syntax: line 3'); };
  assert.deepEqual(dsl.validate('x', boom), { msg: 'syntax: line 3' });
});

test('parseOrDefault returns the user menu when it parses', () => {
  const errors = [];
  const out = dsl.parseOrDefault((t) => `parsed:${t}`, 'mine', 'default', (e) => errors.push(e));
  assert.equal(out, 'parsed:mine');
  assert.deepEqual(errors, []);
});

test('parseOrDefault reports a failure and falls back to the default menu', () => {
  const errors = [];
  const parseText = (t) => { if (t === 'bad') throw new Error('bad menu'); return `parsed:${t}`; };
  assert.equal(dsl.parseOrDefault(parseText, 'bad', 'default', (e) => errors.push(e.message)), 'parsed:default');
  assert.deepEqual(errors, ['bad menu']);
});

test('parseOrDefault lets a failing default propagate', () => {
  const boom = () => { throw new Error('default is broken'); };
  assert.throws(() => dsl.parseOrDefault(boom, 'a', 'b'), /default is broken/);
});

test('the literal true holds without a vars entry, alone and combined', () => {
  assert.equal(dsl.evalCondition('true', {}), true);
  assert.equal(dsl.evalCondition('true&&mac', { mac: false }), false);
  assert.equal(dsl.evalCondition('!true', {}), false);
});
