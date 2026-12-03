#!/usr/bin/env node

// `npm run lint`: ESLint over the project's JavaScript. Any problem, error or
// warning, fails the run, as does an eslint-disable directive that no longer
// suppresses anything.

const path = require('path');

const root = path.resolve(__dirname, '..');

// Files ESLint checks. lib/, _/ and node_modules/ hold vendored and generated
// code and are not listed.
const scope = ['src', 'tauri', 'tools', 'tests-node', 'test'];

async function main() {
  // eslint-disable-next-line global-require, import/no-extraneous-dependencies
  const { ESLint } = require('eslint');
  const eslint = new ESLint({ cwd: root, reportUnusedDisableDirectives: 'error' });
  const results = await eslint.lintFiles(scope);
  const problems = results.reduce((n, r) => n + r.errorCount + r.warningCount, 0);
  if (problems) {
    const formatter = await eslint.loadFormatter('stylish');
    process.stderr.write(`${formatter.format(results)}\n`);
    return 1;
  }
  process.stdout.write('lint ok\n');
  return 0;
}

module.exports = { scope };

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (e) => {
    process.stderr.write(`${e.stack || e}\n`);
    process.exitCode = 2;
  });
}
