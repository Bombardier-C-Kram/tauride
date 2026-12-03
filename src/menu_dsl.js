// The menu description language of the "menu" preference, without the DOM:
// the parser and its conditions, the check that a menu offers Preferences,
// and the fallback to the default menu when a description does not parse.
// The syntax is documented in the default menu text in src/prf.js. Loads as a
// plain script (D.menuDsl) and as a node module. D.parseMenuDSL in
// src/prf_menu.js attaches the actions to the parsed items.
(function menuDslModule(root) {
  const RE = /(!)?(mac|win|browser|local|rp21|tauri|(\(.*\)))/g;

  // Whether a {condition} holds. vars maps the variable names (browser local
  // mac win rp21 tauri, and true) to booleans; operators are !, && and ||
  // with parentheses. A name outside the list is false.
  const evalCondition = (cond, vars) => {
    const test = (_, x, y) => {
      if (!y) return false;
      const exp = y[0] === '(' ? y.slice(1, y.length - 1).replace(RE, test) : y;
      const b = exp.split('||').reduce((op, oc) => {
        const g = oc.split('&&').reduce((ap, ac) => (ac === 'true' || vars[ac]) && ap, true);
        return g || op;
      }, false);
      return x ? !b : b;
    };
    return `(${cond})`.replace(RE, test) === 'true';
  };

  // Parses a description into the top-level menus. Each line is an item whose
  // nesting is its indentation. An item is { ind, '': label, items? } with
  // `cmd` (=CODE) or `silex` (=SILEX(expr)) when it has one; an item with a
  // false condition is omitted, together with its children. A top-level item
  // always has items. onItem(item, { cmd, url, silex }) is called for every
  // parsed item, including omitted ones, so that the caller can attach
  // behaviour; the result is the same items it was given.
  const parse = (md, vars, onItem = () => {}) => {
    const stk = [{ ind: -1, items: [] }];
    const lines = md.split('\n');
    for (let i = 0; i < lines.length; i++) {
      let s = lines[i];
      // =SILEX(expr) runs expr silently (#185). It is taken first: APL uses
      // # and braces, which the rest of the line syntax treats specially.
      let silex = null;
      s = s.replace(/=SILEX\((.*)\)(\s*(?:\{[^{}]*\})?\s*)$/, (_, x, rest) => { silex = x; return rest; });
      s = s.replace(/#.*/, '');
      if (/^\s*$/.test(s)) continue; // eslint-disable-line no-continue
      let cond = ''; s = s.replace(/\{(.*)\}/, (_, x) => { cond = x; return ''; });
      let url = ''; s = s.replace(/=(https?:\/\/\S+)/, (_, x) => { url = x; return ''; });
      let cmd = ''; s = s.replace(/=([a-z][a-z0-9]+)/i, (_, x) => { cmd = x; return ''; });
      const h = { ind: s.replace(/\S.*/, '').length, '': s.replace(/^\s*|\s*$/g, '') };
      while (h.ind <= stk[stk.length - 1].ind) stk.pop();
      if (!cond || evalCondition(cond, vars)) {
        const base = stk[stk.length - 1]; (base.items || (base.items = [])).push(h);
      }
      stk.length !== 1 || h.items || (h.items = []); // force top-level items to be menus
      stk.push(h);
      if (silex) h.silex = silex;
      else if (cmd) h.cmd = cmd;
      onItem(h, { cmd, url, silex });
    }
    return stk[0].items;
  };

  // Whether the items contain the PRF (Preferences) command.
  const hasCommand = (items, cmd) => items.some(
    (x) => x.cmd === cmd || (x.items && hasCommand(x.items, cmd)),
  );

  // null when text is a usable menu, else { msg }: it must parse and offer Preferences.
  const validate = (text, parseText) => {
    try {
      if (!hasCommand(parseText(text), 'PRF')) return { msg: 'Menu must contain the PRF (Preferences) command' };
    } catch (e) {
      return { msg: e.message };
    }
    return null;
  };

  // parseText(text) for the user's description, or for the default when that
  // throws; onError(e) is told about the failure.
  const parseOrDefault = (parseText, text, defaultText, onError = () => {}) => {
    try {
      return parseText(text);
    } catch (e) {
      onError(e);
      return parseText(defaultText);
    }
  };

  const api = {
    evalCondition, parse, hasCommand, validate, parseOrDefault,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.menuDsl = api;
    if (root.D) root.D.menuDsl = api;
  }
}(typeof window !== 'undefined' ? window : {}));
