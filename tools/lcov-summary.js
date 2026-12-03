#!/usr/bin/env node
// Prints per-file line and function coverage from an lcov file, then the total.
// Usage: node tools/lcov-summary.js <lcov.info> [<base directory for file names>]
// The table is also written to summary.txt beside the lcov file.

const fs = require('fs');
const path = require('path');

function parse(text) {
  const files = [];
  let cur = null;
  text.split(/\r?\n/).forEach((line) => {
    const i = line.indexOf(':');
    const key = i < 0 ? line : line.slice(0, i);
    const val = i < 0 ? '' : line.slice(i + 1);
    if (key === 'SF') {
      cur = {
        file: val, lf: 0, lh: 0, fnf: 0, fnh: 0,
      };
      files.push(cur);
    } else if (key === 'end_of_record') {
      cur = null;
    } else if (cur && ['LF', 'LH', 'FNF', 'FNH'].includes(key)) {
      cur[key.toLowerCase()] = Number(val);
    }
  });
  return files;
}

const pct = (hit, found) => (found ? `${((100 * hit) / found).toFixed(1)}%` : '-');

function format(files, base) {
  const rows = files
    .map((f) => ({ ...f, name: path.relative(base, f.file) || f.file }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const total = rows.reduce((t, f) => ({
    lf: t.lf + f.lf, lh: t.lh + f.lh, fnf: t.fnf + f.fnf, fnh: t.fnh + f.fnh,
  }), {
    lf: 0, lh: 0, fnf: 0, fnh: 0,
  });
  const width = Math.max(4, ...rows.map((r) => r.name.length));
  const line = (name, r) => `${name.padEnd(width)}  ${pct(r.lh, r.lf).padStart(7)} ${`${r.lh}/${r.lf}`.padStart(11)}  ${pct(r.fnh, r.fnf).padStart(7)} ${`${r.fnh}/${r.fnf}`.padStart(9)}`;
  return [
    `${'File'.padEnd(width)}  ${'Lines'.padStart(7)} ${''.padStart(11)}  ${'Funcs'.padStart(7)}`,
    ...rows.map((r) => line(r.name, r)),
    line('TOTAL', total),
    '',
  ].join('\n');
}

if (require.main === module) {
  const [file, base = process.cwd()] = process.argv.slice(2);
  if (!file) {
    console.error('usage: lcov-summary.js <lcov.info> [base]');
    process.exit(2);
  }
  const table = format(parse(fs.readFileSync(file, 'utf8')), path.resolve(base));
  fs.writeFileSync(path.join(path.dirname(file), 'summary.txt'), table);
  process.stdout.write(table);
}

module.exports = { parse, format };
