// node test/store-matrix.mjs [memory|redis|blob] -- each suite gets its own local store.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const modes = process.argv.slice(2);
if (!modes.length) modes.push('memory', 'redis', 'blob');
const suites = ['equation-reader', 'solution-check', 'ledger', 'api', 'flow', 'access', 'join', 'store'];
const root = fileURLToPath(new URL('../', import.meta.url));
const osEnv = {};
for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'ComSpec', 'PATHEXT']) {
  if (process.env[key]) osEnv[key] = process.env[key];
}
let failed = false;
for (const mode of modes) {
  if (!['memory', 'redis', 'blob'].includes(mode)) throw new Error('Unknown test storage mode.');
  for (const suite of suites) {
    const result = spawnSync(process.execPath, ['test/' + suite + '.test.mjs'], {
      cwd: root, encoding: 'utf8', timeout: 150000, windowsHide: true, env: { ...osEnv, DF_TEST_STORE: mode },
    });
    const output = (result.stdout || '') + (result.stderr || '');
    const summary = /ALL PASS\s+\((\d+) checks\)/.exec(output);
    const checks = summary ? Number(summary[1]) : (output.match(/^ok\s/gm) || []).length;
    const ok = result.status === 0;
    console.log(mode + ' ' + suite + ' ' + (ok ? 'PASS' : 'FAIL') + ' (' + checks + ' checks)');
    if (!ok) {
      failed = true;
      const lines = output.split(/\r?\n/).filter((s) => /^FAIL|Error|AssertionError|^\s+at file:/.test(s));
      console.error((lines.join('\n') || result.error?.message || 'Suite exited without a result.').replace(/[^\x20-\x7e\n]/g, '?'));
    }
  }
}
process.exitCode = failed ? 1 : 0;
