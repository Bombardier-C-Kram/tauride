// npm run test:unit
// The Debug panel (src/dbg.js) over the real list control (src/listview.js): the thread
// table sorted by thread id, HTML-escaped cells, selecting a stack entry or a thread
// sending the matching message, and the toolbar buttons. The page's DOM is replaced by
// small elements that record innerHTML and handlers; nothing here needs a display.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontend } = require('./support/frontend');

const escapeHtml = (x) => `${x}`.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function setup() {
  const sent = [];
  const classes = [];
  const stats = [];
  const toolbar = {};
  const element = () => ({
    hidden: true, innerHTML: '', className: '', querySelectorAll: () => [],
  });
  const I = { debug: element(), sistack: element(), threads: element() };
  const $ = Object.assign((arg) => {
    if (arg === I.debug) {
      return {
        find: () => ({
          mousedown: (f) => { toolbar.mousedown = f; },
          on: (events, f) => { toolbar[events] = f; },
          click: (f) => { toolbar.click = f; },
        }),
      };
    }
    if (typeof arg === 'string') return { text: (t) => ({ html: () => escapeHtml(t) }) };
    return {
      removeClass: (c) => { classes.push(['remove', c]); },
      addClass: (c) => { classes.push(['add', c]); },
    };
  }, { extend: Object.assign });
  const { D } = loadFrontend({ files: ['src/listview.js', 'src/dbg.js'], extra: { I, $ } });
  D.send = (name, args) => sent.push([name, JSON.parse(JSON.stringify(args))]);
  D.ide = { getStats: () => stats.push(1) };
  const dbg = new D.DBG();
  const row = (list, index) => ({
    className: 'stackitem ctl_listview_item',
    dataset: { itemid: String(index) },
    parentNode: list,
  });
  return {
    D, dbg, I, sent, classes, stats, toolbar, row,
  };
}

const thread = (tid, description = 'd', state = 's', flags = '') => ({
  tid, description, state, flags,
});

test('both lists are shown, empty, with their no-item messages', () => {
  const { I } = setup();
  assert.equal(I.debug.hidden, 0);
  assert.equal(I.sistack.hidden, 0);
  assert.match(I.sistack.innerHTML, /<tr><td>&lt;no stack&gt;<\/td><\/tr>/);
  assert.match(I.threads.innerHTML, /<tr><td>&lt;no threads&gt;<\/td><\/tr>/);
  assert.equal(I.threads.className, 'ctl_listview');
});

test('threads are listed in thread id order with every column escaped', () => {
  const { dbg, I } = setup();
  dbg.threads.render([
    thread(3, 'c', 'Paused', 'x'), thread(-1, '<main>', 'Run', ''), thread(2, 'b&b', 'Wait', ''),
  ]);
  const ids = [...I.threads.innerHTML.matchAll(/class=thread_tid>(-?\d+)</g)].map((m) => +m[1]);
  assert.deepEqual(ids, [-1, 2, 3]);
  assert.match(I.threads.innerHTML, /class=thread_desc>&lt;main&gt;<\/td>/);
  assert.match(I.threads.innerHTML, /class=thread_desc>b&amp;b<\/td>/);
  assert.match(I.threads.innerHTML, /class=thread_state>Paused<\/td><td class=thread_tid>3<\/td><td class=thread_flags>x</);
  assert.equal((I.threads.innerHTML.match(/threaditem ctl_listview_item/g) || []).length, 3);
});

test('rendering an empty array goes back to the no-threads message', () => {
  const { dbg, I } = setup();
  dbg.threads.render([thread(1)]);
  dbg.threads.render([]);
  assert.match(I.threads.innerHTML, /&lt;no threads&gt;/);
});

test('clicking a thread row switches to that thread by its id, after sorting', () => {
  const {
    dbg, I, sent, row, classes,
  } = setup();
  dbg.threads.render([thread(9, 'nine'), thread(4, 'four'), thread(6, 'six')]);
  I.threads.onclick({ target: row(I.threads, 0) });
  I.threads.onclick({ target: row(I.threads, 2) });
  assert.deepEqual(sent, [['SetThread', { tid: 4 }], ['SetThread', { tid: 9 }]]);
  assert.deepEqual(dbg.threads.selected, thread(9, 'nine'));
  assert.deepEqual(classes.filter((c) => c[0] === 'add'), [['add', 'selected'], ['add', 'selected']]);
});

test('a click inside a cell selects its row', () => {
  const { dbg, I, sent } = setup();
  dbg.threads.render([thread(7)]);
  const rowEl = {
    className: 'threaditem ctl_listview_item', dataset: { itemid: '0' }, parentNode: I.threads,
  };
  const cell = { className: 'thread_desc', parentNode: rowEl };
  I.threads.onclick({ target: cell });
  assert.deepEqual(sent, [['SetThread', { tid: 7 }]]);
});

test('a click on the list outside any row sends nothing', () => {
  const { dbg, I, sent } = setup();
  dbg.threads.render([thread(7)]);
  I.threads.onclick({ target: { className: '', parentNode: I.threads } });
  assert.deepEqual(sent, []);
});

test('stack entries are shown in order, escaped, and selecting one sets the SI stack', () => {
  const {
    dbg, I, sent, row,
  } = setup();
  dbg.sistack.render([{ description: '#.f[3] <x>' }, { description: '#.g[1]' }]);
  assert.match(I.sistack.innerHTML, /class=stack_desc> #\.f\[3\] &lt;x&gt;<\/td>/);
  assert.ok(I.sistack.innerHTML.indexOf('#.f[3]') < I.sistack.innerHTML.indexOf('#.g[1]'));
  I.sistack.onclick({ target: row(I.sistack, 1) });
  I.sistack.onclick({ target: row(I.sistack, 0) });
  assert.deepEqual(sent, [
    ['SetSIStack', { stack: '#.g[1]' }], ['SetSIStack', { stack: '#.f[3] <x>' }],
  ]);
});

test('the SI stack keeps the interpreter order (it is not sorted)', () => {
  const { dbg, I } = setup();
  dbg.sistack.render([{ description: 'z' }, { description: 'a' }]);
  const at = (d) => I.sistack.innerHTML.indexOf(`class=stack_desc> ${d}<`);
  assert.ok(at('z') > 0 && at('z') < at('a'));
});

test('Continue sends the selected thread, RestartThreads sends nothing else, Refresh asks for stats', () => {
  const {
    dbg, I, sent, row, stats,
  } = setup();
  dbg.threads.render([thread(2), thread(5)]);
  I.threads.onclick({ target: row(I.threads, 1) });
  sent.length = 0;
  dbg.RM();
  dbg.MA();
  dbg.TFR();
  assert.deepEqual(sent, [['Continue', { win: 5 }], ['RestartThreads', {}]]);
  assert.equal(stats.length, 1);
});

test('before any selection Continue names thread 0', () => {
  const { dbg, sent } = setup();
  dbg.RM();
  assert.deepEqual(sent, [['Continue', { win: 0 }]]);
});

test('a toolbar button click runs the command named in its class and is consumed', () => {
  const { dbg, toolbar, sent } = setup();
  dbg.threads.selected = thread(3);
  const button = (name) => ({ matches: (s) => s === '.tb_btn', className: `tb_btn tb_${name}` });
  assert.equal(toolbar.click({ currentTarget: button('RM') }), false);
  assert.equal(toolbar.click({ currentTarget: button('MA') }), false);
  assert.deepEqual(sent, [['Continue', { win: 3 }], ['RestartThreads', {}]]);
  assert.equal(toolbar.click({ currentTarget: { matches: () => false, className: 'other' } }), true);
  assert.equal(toolbar.click({ currentTarget: button('ZZ') }), false, 'an unknown button does nothing');
});

test('toolbar buttons show an armed state while the mouse is down', () => {
  const { toolbar } = setup();
  const prevented = [];
  const classes = new Set(['tb_btn']);
  const target = {
    matches: (s) => s === '.tb_btn',
    className: 'tb_btn',
    classList: { remove: (c) => classes.add(`removed:${c}`) },
  };
  toolbar.mousedown({ currentTarget: target, preventDefault: () => prevented.push('down') });
  assert.equal(target.className, 'tb_btn armed');
  toolbar['mouseout mouseup']({ currentTarget: target, preventDefault: () => prevented.push('up') });
  assert.ok(classes.has('removed:armed'));
  assert.deepEqual(prevented, ['down', 'up']);
});
