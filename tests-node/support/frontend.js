// Loads real frontend modules from src/ into a vm context for platform-specific tests.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const root = process.env.TAURIDE_TEST_ROOT || path.resolve(__dirname, '../..');

// platform: 'mac' | 'win' | 'linux'. electron: true when the page runs in a native shell
// (D.el is set, as it is in Tauride), false for browser-only Ride.
function loadFrontend({
  platform = 'linux', electron = true, tauri = true, local = true, language = 'en-US',
  files = [], extra = {},
} = {}) {
  const store = {};
  const localStorage = {
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: (key) => { delete store[key]; },
  };
  const externalUrls = [];
  const D = {
    openExternal: (url) => externalUrls.push(url),
    mac: platform === 'mac',
    win: platform === 'win',
    lb: { order: '' },
    prf_tabs: {},
    commands: {},
    keyMap: { dyalogDefault: {} },
    informal: [],
    isLocalInterpreter: local,
    ide: null,
  };
  if (electron) D.el = {};
  const $ = Object.assign(() => [], { extend: Object.assign, err: () => {} });
  const context = vm.createContext({
    D,
    $,
    localStorage,
    console,
    navigator: { language },
    setTimeout() {},
    URL,
    window: tauri ? { __RIDE__: {} } : {},
    nodeRequire: undefined,
    ...extra,
  });
  context.window.D = D; // a page's D is a property of window; the pure modules publish on it
  files.forEach((file) => {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    vm.runInContext(source, context, { filename: pathToFileURL(path.join(root, file)).href });
  });
  return {
    D, context, store, externalUrls,
  };
}

module.exports = { loadFrontend, root };
