const test = require('node:test');
const assert = require('node:assert/strict');
const { stripSourceMap } = require('../tauri/sourcemap');

test('drops a trailing sourceMappingURL comment from a script', () => {
  assert.equal(stripSourceMap('a();\n//# sourceMappingURL=toastr.js.map'), 'a();\n');
  assert.equal(stripSourceMap('a();\n//# sourceMappingURL=x.map\n'), 'a();\n');
});

test('drops the old //@ form and the CSS form', () => {
  assert.equal(stripSourceMap('a();\n//@ sourceMappingURL=x.map'), 'a();\n');
  assert.equal(stripSourceMap('p{}\n/*# sourceMappingURL=x.css.map */'), 'p{}\n');
});

test('leaves other text alone', () => {
  const s = 'var u = "//# sourceMappingURL=in-a-string";\nf();\n';
  assert.equal(stripSourceMap(s), s);
  assert.equal(stripSourceMap('f();\n'), 'f();\n');
});
