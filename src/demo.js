// support for presentations
(function Demo() {
  let lines = [];
  let index = -1;
  let inp; // inp:an <input type=file> used to open the file chooser dialog
  function move(d) {
    if (index + d >= 0 && index + d < lines.length) {
      index += d;
      D.ide.wins[0].loadLine(lines[index]);
    }
  }
  function loadDemoScript(f) { // f:path to file, ignored if empty
    f && nodeRequire('fs').readFile(f, 'utf8', (err, s) => {
      if (err) { $.err('Cannot load demo file'); return; }
      index = -1;
      let indent = 6;
      lines = s.replace(/^[\ufeff\ufffe]/, '').split(/\r?\n/)
        .map((l) => {
          const [, m] = l.match(/^\s*&&(.*)/) || [];
          if (m) {
            m.replace(/(\w*)=([^\s]*)/g, (x, k, v) => {
              k === 'indent' && (indent = +v);
            });
          }
          return ' '.repeat(indent) + l;
        })
        .filter((x) => !/^\s*&(⍝|&)/.test(x));
    });
  }
  D.el && loadDemoScript(process.env.RIDE_DEMO_SCRIPT);
  $.extend(D.commands, {
    DMN() { move(1); }, // next line
    DMP() { move(-1); }, // prev line
    DMR() { // load demo script
      if (!D.el || D.ide.floating) return;
      if (!inp) {
        inp = document.createElement('input');
        inp.type = 'file';
        inp.hidden = 1;
        document.body.appendChild(inp);
        inp.onchange = () => { loadDemoScript(inp.files[0].path); };
      }
      inp.value = '';
      inp.click();
    },
  });
}());
