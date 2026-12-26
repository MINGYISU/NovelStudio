import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

function playwrightTests(suite) {
  return [
    ...suite.specs.flatMap((spec) =>
      spec.tests.flatMap((test) =>
        test.results.map((result) => ({
          name: `${spec.file}:${spec.line} ${spec.title}`,
          duration: result.duration,
        })),
      ),
    ),
    ...(suite.suites ?? []).flatMap(playwrightTests),
  ];
}

export function slowest(report) {
  const tests = report.testResults
    ? report.testResults.flatMap((file) =>
        file.assertionResults.map((test) => ({
          name: `${relative(process.cwd(), file.name)} ${test.fullName}`,
          duration: test.duration,
        })),
      )
    : report.suites.flatMap(playwrightTests);
  return tests
    .filter((test) => Number.isFinite(test.duration))
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 10);
}

export function testSummary(path) {
  try {
    const tests = slowest(JSON.parse(readFileSync(path, 'utf8')));
    if (!tests.length) return 'No timed tests reported.';
    const lines = tests.map(({ duration, name }) => {
      const label = name.replace(/[`\r\n]/g, ' ').slice(0, 240);
      return `- ${(duration / 1000).toFixed(3)} s — \`${label}\``;
    });
    return ['Slowest tests', '', ...lines].join('\n');
  } catch {
    return 'Test timings unavailable. Check the test step log.';
  }
}

if (import.meta.main) {
  const [, , suite, path] = process.argv;
  const elapsed = Math.floor(Date.now() / 1000) - Number(process.env.JOB_START);
  console.log(`### ${suite} job · ${elapsed} s elapsed\n\n${testSummary(path)}`);
}
