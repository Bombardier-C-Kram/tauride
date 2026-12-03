#!/usr/bin/env node
/* eslint-disable no-console, no-continue, no-restricted-syntax */

// ESLint ratchet. `npm run lint` fails on problems that are not in
// tools/lint-baseline.json; `npm run lint:baseline` rewrites the baseline from
// the current tree.
//
// A problem is identified by file, rule and the trimmed text of the line it is
// reported on, so edits elsewhere in the file do not invalidate the baseline.
// The baseline stores a count per identity; identical lines that violate the
// same rule share one entry. A file/rule/line identity fails when the tree has
// more occurrences than the baseline.

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const baselinePath = path.join(__dirname, 'lint-baseline.json');

// Files ESLint checks. lib/, _/ and node_modules/ hold vendored and generated
// code and are not listed.
const scope = ['src', 'tauri', 'tools', 'tests-node', 'test'];

const parseErrorRule = 'parse-error';

// problems: [{ file, rule, text }] -> { file: { rule: { text: count } } }
// Line text is arbitrary source, so every level is a prototype-less map: a
// line such as `constructor` or `__proto__` is an ordinary key.
const dict = () => Object.create(null);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function summarise(problems) {
  const out = dict();
  for (const { file, rule, text } of problems) {
    const rules = out[file] || (out[file] = dict());
    const texts = rules[rule] || (rules[rule] = dict());
    texts[text] = (texts[text] || 0) + 1;
  }
  return out;
}

// Re-keys a summary (or the parsed baseline) into prototype-less maps in
// sorted order.
function sorted(summary) {
  const out = dict();
  for (const file of Object.keys(summary).sort()) {
    out[file] = dict();
    for (const rule of Object.keys(summary[file]).sort()) {
      out[file][rule] = dict();
      for (const text of Object.keys(summary[file][rule]).sort()) {
        out[file][rule][text] = summary[file][rule][text];
      }
    }
  }
  return out;
}

// Returns { added, removable }: lists of { file, rule, text, count } where the
// current tree has more (added) or fewer (removable) occurrences than baseline.
function compare(baselineJson, currentJson) {
  const baseline = sorted(baselineJson);
  const current = sorted(currentJson);
  const added = [];
  const removable = [];
  const walk = (a, b, onDiff) => {
    for (const file of Object.keys(a)) {
      for (const rule of Object.keys(a[file])) {
        for (const text of Object.keys(a[file][rule])) {
          const have = a[file][rule][text];
          const was = has(b, file) && has(b[file], rule) && has(b[file][rule], text)
            ? b[file][rule][text] : 0;
          if (have > was) {
            onDiff({
              file, rule, text, count: have - was,
            });
          }
        }
      }
    }
  };
  walk(current, baseline, (d) => added.push(d));
  walk(baseline, current, (d) => removable.push(d));
  return { added, removable };
}

function count(summary) {
  let n = 0;
  for (const f of Object.values(summary)) {
    for (const r of Object.values(f)) for (const c of Object.values(r)) n += c;
  }
  return n;
}

async function collect() {
  // eslint-disable-next-line global-require, import/no-extraneous-dependencies
  const { ESLint } = require('eslint');
  const eslint = new ESLint({ cwd: root });
  const results = await eslint.lintFiles(scope);
  const problems = [];
  for (const r of results) {
    if (!r.messages.length) continue;
    const lines = fs.readFileSync(r.filePath, 'utf8').split(/\r?\n/);
    const file = path.relative(root, r.filePath).split(path.sep).join('/');
    for (const m of r.messages) {
      const text = m.fatal
        ? m.message
        : (lines[m.line - 1] || '').trim();
      problems.push({ file, rule: m.ruleId || parseErrorRule, text });
    }
  }
  return problems;
}

function show(list, limit) {
  for (const d of list.slice(0, limit)) {
    console.error(`  ${d.file}  ${d.rule}  x${d.count}\n    ${d.text.slice(0, 160)}`);
  }
  if (list.length > limit) console.error(`  ... and ${list.length - limit} more`);
}

async function main(argv) {
  const current = summarise(await collect());
  if (argv.includes('--update')) {
    fs.writeFileSync(baselinePath, `${JSON.stringify(sorted(current), null, 1)}\n`);
    console.log(`lint baseline written: ${count(current)} problems`);
    return 0;
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const { added, removable } = compare(baseline, current);
  if (added.length) {
    const total = added.reduce((n, d) => n + d.count, 0);
    console.error(`${total} new lint problem(s) not in the baseline:`);
    show(added, 50);
    console.error('Fix them (npx eslint --fix <file> clears most). Do not add them to the baseline.');
    return 1;
  }
  console.log(`lint ok: ${count(current)} baseline problems remain`);
  if (removable.length) {
    console.log(`${removable.length} baseline entr${removable.length === 1 ? 'y is' : 'ies are'} fixed; run npm run lint:baseline and commit to shrink it.`);
  }
  return 0;
}

module.exports = {
  summarise, compare, count, sorted,
};

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => {
    console.error(e);
    process.exitCode = 2;
  });
}
