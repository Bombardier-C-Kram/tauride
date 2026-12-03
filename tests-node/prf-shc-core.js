// npm run test:unit
// Shortcut preferences logic without the DOM (src/prf_shc_core.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/prf_shc_core');

// Orders modifiers as the real canonicalShortcut does, enough for these cases.
const canonical = (s) => {
  const parts = s.split('+');
  const key = parts.pop();
  return [...parts.sort(), key].join('+');
};

test('duplicateFlags marks every member of a clashing group, regardless of modifier order', () => {
  assert.deepEqual(
    core.duplicateFlags(['Ctrl+Shift+A', 'F5', 'Shift+Ctrl+A', 'Ctrl+B'], canonical),
    [true, false, true, false],
  );
});

test('duplicateFlags flags all of three and nothing for unique or empty input', () => {
  assert.deepEqual(core.duplicateFlags(['A', 'A', 'A'], canonical), [true, true, true]);
  assert.deepEqual(core.duplicateFlags(['A', 'B'], canonical), [false, false]);
  assert.deepEqual(core.duplicateFlags([], canonical), []);
});

test('splitStroke separates keys but keeps a plus key', () => {
  assert.deepEqual(core.splitStroke('Ctrl+Shift+A'), ['Ctrl', 'Shift', 'A']);
  assert.deepEqual(core.splitStroke('Ctrl++'), ['Ctrl', '+']);
  assert.deepEqual(core.splitStroke('Ctrl+Shift+='), ['Ctrl', 'Shift', '=']);
  assert.deepEqual(core.splitStroke('F5'), ['F5']);
});

const cmds = [
  ['ED', 'Edit', ['Shift+Enter']],
  ['TC', 'Trace', ['Ctrl+Enter']],
  ['PF1', '', []],
];

test('overrides drops a command whose keys equal its defaults, in any order', () => {
  const out = core.overrides(
    { ED: ['Shift+Enter'], TC: ['Alt+T'], PF1: [] },
    cmds,
    {
      loadedKeys: {}, loadedEffective: {}, mac: false, canonical,
    },
  );
  assert.deepEqual(out, { TC: ['Alt+T'] });
});

test('overrides keeps an explicit empty binding for a command that has defaults', () => {
  const out = core.overrides(
    { ED: [], TC: ['Ctrl+Enter'], PF1: [] },
    cmds,
    {
      loadedKeys: {}, loadedEffective: {}, mac: false, canonical,
    },
  );
  assert.deepEqual(out, { ED: [] });
});

test('overrides canonicalises the defaults before comparing', () => {
  const out = core.overrides(
    { ED: ['Ctrl+Shift+Enter'], TC: [] },
    [['ED', '', ['Shift+Ctrl+Enter']], ['TC', '', []]],
    {
      loadedKeys: {}, loadedEffective: {}, mac: false, canonical,
    },
  );
  assert.deepEqual(out, {});
});

test('overrides does not modify its input', () => {
  const edited = { ED: ['Shift+Enter'], TC: [], PF1: [] };
  core.overrides(edited, cmds, {
    loadedKeys: {}, loadedEffective: {}, mac: false, canonical,
  });
  assert.deepEqual(edited, { ED: ['Shift+Enter'], TC: [], PF1: [] });
});

test('on macOS an unchanged command keeps its saved override, or none', () => {
  const loadedEffective = { ED: ['Cmd+E'], TC: ['Cmd+T'], PF1: [] };
  const out = core.overrides(
    { ED: ['Cmd+E'], TC: ['Cmd+T'], PF1: [] },
    cmds,
    {
      loadedKeys: { ED: ['Cmd+E', 'Option+E'] }, loadedEffective, mac: true, canonical,
    },
  );
  assert.deepEqual(out, { ED: ['Cmd+E', 'Option+E'] });
});

test('on macOS a changed command is compared with the defaults as elsewhere', () => {
  const loadedEffective = { ED: ['Cmd+E'], TC: ['Cmd+T'], PF1: [] };
  const out = core.overrides(
    { ED: ['Cmd+X'], TC: ['Ctrl+Enter'], PF1: [] },
    cmds,
    {
      loadedKeys: {}, loadedEffective, mac: true, canonical,
    },
  );
  assert.deepEqual(out, { ED: ['Cmd+X'] });
});

test('invertKeys maps each stroke to its command; the last command wins a clash', () => {
  assert.deepEqual(
    core.invertKeys({ ED: ['A', 'B'], TC: ['C', 'A'], NONE: [] }),
    { A: 'TC', B: 'ED', C: 'TC' },
  );
  assert.deepEqual(core.invertKeys({}), {});
});
