// The part of tauri/shim.js that needs neither the page nor Tauri: the
// path, querystring and EventEmitter built-ins, the translation of a sync
// bridge failure and of a socket failure into a Node-style Error, and the
// small naming helpers. It is injected as its own script ahead of shim.js
// (src-tauri/src/lib.rs concatenates the two) and publishes itself as
// window.__rideShimCore; node loads it with require for `npm run test:unit`.
(function shimCoreModule(root) {
  // Text for a log line.
  const fmt = (x) => {
    if (x instanceof Error) return `${x.name}: ${x.message}${x.stack ? `\n${x.stack}` : ''}`;
    if (typeof x === 'string') return x;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  };

  // WebView2 serves custom schemes as http://<scheme>.localhost, not
  // <scheme>://localhost.
  const schemeUrl = (platform, scheme) => (platform === 'windows' ? `http://${scheme}.localhost` : `${scheme}://localhost`);

  // Sessions: one process runs several, each in a window whose id is
  // k * 1e6 + 1 for session k (src-tauri/src/win.rs); a session's helper
  // windows have ids in its range.
  const SESSION_SPAN = 1e6;
  const labelId = (label) => (label === 'main' ? 1 : +label.slice(1));
  const idLabel = (id) => (id === 1 ? 'main' : `w${id}`);
  const sessionLabelOf = (label) => idLabel(
    (Math.floor(labelId(label) / SESSION_SPAN) * SESSION_SPAN) + 1,
  );

  // The platform is Rust's OS name; Ride tests Node's (win32, darwin, linux).
  const nodePlatform = (platform) => ({ windows: 'win32', macos: 'darwin' }[platform] || platform);
  // "en_GB.UTF-8" -> "en-GB", as os-locale reports it.
  const localeId = (locale) => locale.split('.')[0].replace('_', '-');

  const toText = (d) => (typeof d === 'string' ? d : String(d));
  const encOf = (o) => (typeof o === 'string' ? o : o && o.encoding);

  // The Error for a failed sync bridge call: message and code are the Rust
  // side's. expected marks the failures that are answers rather than
  // problems (a missing file for a probe or a read), which are not logged.
  const syncError = (op, err) => {
    const error = new Error(err.message);
    error.code = err.code;
    const expected = /^fs\/(exists|stat|readFile)$/.test(op) && error.code === 'ENOENT';
    return { error, expected };
  };

  const nodeErr = (e) => {
    const x = new Error((e && e.message) || String(e));
    if (e && e.code) x.code = e.code;
    return x;
  };

  // The POSIX path module; cwd() supplies the process's working directory.
  const createPath = (cwd) => {
    const path = {
      sep: '/',
      delimiter: ':',
      isAbsolute: (p) => p.startsWith('/'),
      normalize(p) {
        const abs = p.startsWith('/');
        const out = [];
        p.split('/').forEach((s) => {
          if (!s || s === '.') return;
          if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(s);
        });
        const r = (abs ? '/' : '') + out.join('/');
        return r || (abs ? '/' : '.');
      },
      join: (...a) => path.normalize(a.filter((s) => s !== '').join('/')),
      resolve: (...a) => {
        let r = '';
        for (let i = a.length - 1; i >= 0 && !r.startsWith('/'); i -= 1) r = a[i] + (r ? `/${r}` : '');
        return path.normalize(r.startsWith('/') ? r : `${cwd()}/${r}`);
      },
      dirname(p) {
        const trimmed = p.replace(/\/+$/, '');
        if (!trimmed && p) return '/';
        const i = trimmed.lastIndexOf('/');
        if (i < 0) return '.';
        return i === 0 ? '/' : trimmed.slice(0, i);
      },
      basename(p, ext) { let b = p.replace(/\/+$/, '').split('/').pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
      extname(p) { const b = path.basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
      relative(from, to) {
        const f = path.resolve(from).split('/').filter(Boolean);
        const t = path.resolve(to).split('/').filter(Boolean);
        let i = 0;
        while (i < f.length && i < t.length && f[i] === t[i]) i += 1;
        return [...f.slice(i).map(() => '..'), ...t.slice(i)].join('/');
      },
    };
    path.posix = path;
    return path;
  };

  class EventEmitter {
    constructor() { this._ev = {}; }

    on(n, f) { (this._ev[n] = this._ev[n] || []).push(f); return this; }

    addListener(n, f) { return this.on(n, f); }

    once(n, f) {
      const g = (...a) => { this.off(n, g); f.apply(this, a); };
      g.orig = f;
      return this.on(n, g);
    }

    off(n, f) {
      const l = this._ev[n];
      if (l) this._ev[n] = l.filter((g) => g !== f && g.orig !== f);
      return this;
    }

    removeListener(n, f) { return this.off(n, f); }

    removeAllListeners(n) { if (n) delete this._ev[n]; else this._ev = {}; return this; }

    listeners(n) { return (this._ev[n] || []).slice(); }

    listenerCount(n) { return (this._ev[n] || []).length; }

    emit(n, ...a) {
      const l = this._ev[n];
      if (!l || !l.length) { if (n === 'error') throw a[0]; return false; }
      l.slice().forEach((f) => f.apply(this, a));
      return true;
    }
  }

  const querystring = {
    parse(s) {
      const o = {};
      (s || '').split('&').filter(Boolean).forEach((kv) => {
        const i = kv.indexOf('=');
        const k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' '));
        const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
        o[k] = k in o ? [].concat(o[k], v) : v;
      });
      return o;
    },
    stringify: (o) => Object.keys(o).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(o[k])}`).join('&'),
  };

  const api = {
    schemeUrl,
    SESSION_SPAN,
    labelId,
    idLabel,
    sessionLabelOf,
    nodePlatform,
    localeId,
    toText,
    encOf,
    syncError,
    nodeErr,
    createPath,
    EventEmitter,
    querystring,
    fmt,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  // eslint-disable-next-line no-underscore-dangle
  else root.__rideShimCore = api;
}(typeof window !== 'undefined' ? window : {}));
