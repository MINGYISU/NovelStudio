import { expect, it } from 'vitest';
import { changedCode } from './check-fast.mjs';
import { slowest, testSummary } from './ci-summary.mjs';

it('selects code once and preserves spaces in file names', () => {
  expect(changedCode(['', 'a.ts', 'b c.tsx', 'a.ts', 'docs/a.md', 'run.mjs'])).toEqual([
    'a.ts',
    'b c.tsx',
    'run.mjs',
  ]);
});

it('ranks individual Vitest cases and ignores missing timings', () => {
  const assertionResults = Array.from({ length: 12 }, (_, duration) => ({
    fullName: String(duration),
    duration,
  }));
  const tests = slowest({
    testResults: [{ name: 'a.ts', assertionResults: [{}, ...assertionResults] }],
  });
  expect(tests).toHaveLength(10);
  expect(tests[0]).toEqual({ name: 'a.ts 11', duration: 11 });
  expect(tests.at(-1).duration).toBe(2);
});

it('includes nested Playwright tests and their locations', () => {
  const spec = { file: 'a.ts', line: 5, title: 'save', tests: [{ results: [{ duration: 50 }] }] };
  expect(slowest({ suites: [{ specs: [], suites: [{ specs: [spec] }] }] })).toEqual([
    { name: 'a.ts:5 save', duration: 50 },
  ]);
});

it('reports missing timings without masking an earlier failure', () => {
  expect(testSummary('')).toContain('unavailable');
});
