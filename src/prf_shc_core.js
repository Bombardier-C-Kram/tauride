// The logic of Preferences > Shortcuts that does not touch the DOM: which
// keystrokes are duplicates, how a keystroke is split into keys, which of the
// edited bindings are saved as overrides of the defaults, and how bindings
// are inverted into the keystroke -> command map the editors use. Loads as a
// plain script (D.prfShcCore) and as a node module; src/prf_shc.js uses it.
(function prfShcCoreModule(root) {
  // For each keystroke text, whether another one is the same shortcut once
  // canonical() has normalised it (so "Ctrl+Shift+A" and "Shift+Ctrl+A" clash).
  const duplicateFlags = (strokes, canonical) => {
    const count = new Map();
    const keys = strokes.map(canonical);
    keys.forEach((k) => count.set(k, (count.get(k) || 0) + 1));
    return keys.map((k) => count.get(k) > 1);
  };

  // "Ctrl+Shift++" -> ['Ctrl', 'Shift', '+']: a + followed by a character
  // separates keys, so the plus key itself survives.
  const splitStroke = (x) => x.replace(/\+(.)/g, '\n$1').split('\n');

  const sameSet = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());

  // The bindings to save. edited maps each command code to the keystrokes now
  // shown for it; cmds is the command table ([code, description, defaults]);
  // loadedKeys are the overrides that were saved when the tab loaded and
  // loadedEffective the bindings in force then. A command left at its defaults
  // is dropped from the result. On macOS the bindings shown are effective ones
  // that may come from the platform's own table, so a command left unchanged
  // keeps the override it had (or none) instead of being compared with cmds.
  const overrides = (edited, cmds, {
    loadedKeys, loadedEffective, mac, canonical,
  }) => {
    const h = { ...edited };
    cmds.forEach(([c, , defaults]) => {
      if (mac && sameSet(h[c], loadedEffective[c])) {
        if (Object.prototype.hasOwnProperty.call(loadedKeys, c)) h[c] = loadedKeys[c];
        else delete h[c];
      } else if (sameSet(h[c], defaults.map(canonical))) delete h[c];
    });
    return h;
  };

  // { CMD: ['Ctrl+A', ...] } -> { 'Ctrl+A': 'CMD' }; a stroke bound twice
  // belongs to the command listed last.
  const invertKeys = (keys) => {
    const h = {};
    Object.keys(keys).forEach((command) => {
      keys[command].forEach((stroke) => { h[stroke] = command; });
    });
    return h;
  };

  const api = {
    duplicateFlags, splitStroke, overrides, invertKeys,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.prfShcCore = api;
    if (root.D) root.D.prfShcCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));
