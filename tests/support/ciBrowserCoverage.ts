import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type ReportTest = {
  projectName: string;
  expectedStatus: string;
  results: { status: string; retry: number }[];
};
type Suite = {
  suites?: Suite[];
  specs?: { id: string; tests: ReportTest[] }[];
};
export type BrowserReport = Suite & { errors?: unknown[] };

export function cases(report: BrowserReport, executed = false): string[] {
  if (report.errors?.length) throw new Error('Browser report contains errors');
  const ids: string[] = [];
  function visit(suite: Suite) {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        if (!spec.id || typeof test.projectName !== 'string') throw new Error('Missing test identity');
        if (executed && (test.expectedStatus !== 'passed' || test.results.length !== 1 ||
          test.results[0].status !== 'passed' || test.results[0].retry !== 0)) {
          throw new Error(`Test did not pass once without retry: ${spec.id}`);
        }
        ids.push(`${spec.id}:${test.projectName}`);
      }
    }
    for (const child of suite.suites ?? []) visit(child);
  }
  visit(report);
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Empty or duplicate test inventory');
  return ids.sort();
}

export function verifyCoverage(inventory: BrowserReport, shards: BrowserReport[]): number {
  const expected = cases(inventory);
  const actual = shards.flatMap((report) => cases(report, true)).sort();
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    throw new Error('Executed shards must cover the full inventory exactly once');
  }
  return actual.length;
}

export function verifyEvidence(root: string): number {
  const load = (path: string): BrowserReport => JSON.parse(readFileSync(path, 'utf8'));
  // Read only the required results; retained failure traces from earlier manual
  // attempts are separate artifacts and must never be interpreted as shard results.
  const shards = ['normal-1', 'normal-2', 'scale-1', 'scale-2', 'scale-3'];
  return verifyCoverage(load(resolve(root, 'inventory', 'inventory.json')),
    shards.map((name) => load(resolve(root, `browser-${name}`, 'results.json'))));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2];
  if (!root) throw new Error('Provide the downloaded evidence directory');
  const count = verifyEvidence(root);
  console.log(`Verified ${count} browser tests executed exactly once across all five shards.`);
}
