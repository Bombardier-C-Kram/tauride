const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, format } = require('../tools/lcov-summary');

const lcov = [
  'TN:', 'SF:/r/a.rs', 'FNF:4', 'FNH:3', 'LF:10', 'LH:5', 'end_of_record',
  'SF:/r/sub/b.rs', 'FNF:0', 'FNH:0', 'LF:10', 'LH:10', 'end_of_record',
].join('\n');

test('lcov records parse into per-file line and function counts', () => {
  assert.deepEqual(parse(lcov).map(({
    file, lf, lh, fnf, fnh,
  }) => [file, lf, lh, fnf, fnh]), [
    ['/r/a.rs', 10, 5, 4, 3],
    ['/r/sub/b.rs', 10, 10, 0, 0],
  ]);
});

test('summary lists files relative to the base and totals them', () => {
  const rows = format(parse(lcov), '/r').trim().split('\n').map((l) => l.split(/\s+/));
  assert.deepEqual(rows[1].slice(0, 4), ['a.rs', '50.0%', '5/10', '75.0%']);
  assert.equal(rows[2][0], path.join('sub', 'b.rs'));
  assert.deepEqual(rows[3].slice(0, 4), ['TOTAL', '75.0%', '15/20', '75.0%']);
});
