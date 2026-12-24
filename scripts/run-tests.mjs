// Wait for test processes to close their files (including SQLite on Windows)
// before removing only this invocation's private test directory.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(import.meta.resolve('tsx/cli'));
const tests = readdirSync('tests').filter(name => name.endsWith('.test.ts')).sort();
if (!tests.length) throw Error('No test files found');
const dir = mkdtempSync(join(tmpdir(), 'suite-'));
const original = lstatSync(dir);
const child = spawnSync(process.execPath,
  [cli, '--test', ...tests.map(name => join('tests', name)), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
  });
if (child.error) throw child.error;
if (child.status !== null) {
  const final = lstatSync(dir);
  if (!final.isDirectory() || final.dev !== original.dev || final.ino !== original.ino)
    throw Error('Test directory changed during the run');
  rmSync(dir, { recursive: true, maxRetries: 4 });
}
process.exitCode = child.status ?? 1;
