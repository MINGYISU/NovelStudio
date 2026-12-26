import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

export function changedCode(paths) {
  return [...new Set(paths)].filter((file) => /\.[cm]?[jt]sx?$/.test(file));
}

if (import.meta.main) {
  const git = (...args) => execFileSync('git', [...args, '-z'], { encoding: 'utf8' }).split('\0');
  const files = changedCode([
    ...git('diff', '--name-only', '--diff-filter=ACMRT', 'HEAD'),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]).filter(existsSync);

  // npm puts local binaries on PATH. Pass filenames as arguments, never shell text.
  const run = (command, ...args) => {
    const result = spawnSync(command, args, { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  };
  run('git', 'diff', '--check', 'HEAD');
  if (files.length) {
    run('prettier', '--check', '--', ...files);
    run('eslint', '--', ...files);
  }
  console.log('Running affected Vitest tests only. Full validation is still required.');
  run('vitest', 'run', '--changed', '--passWithNoTests');
}
