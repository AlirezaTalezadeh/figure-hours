// Runs every case in cases.json through the engine and compares the results.
// Usage: node check.ts   (Node 22.18 or newer, nothing to install)
import { deepStrictEqual } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  calculateHours,
  calculateOvertime,
  calculateTimeCard,
  convertDecimal,
  exportCsv,
} from './time-engine.ts';

interface Case {
  id: string;
  tool: string;
  input: unknown;
  expected: unknown;
}

const tools: Record<string, (input: unknown) => unknown> = {
  hours: calculateHours,
  'time-card': calculateTimeCard,
  overtime: calculateOvertime,
  decimal: convertDecimal,
  export: exportCsv,
};

const file = new URL('./cases.json', import.meta.url);
const { cases } = JSON.parse(readFileSync(file, 'utf8')) as { cases: Case[] };

let failed = 0;
for (const { id, tool, input, expected } of cases) {
  try {
    const run = tools[tool];
    if (!run) throw new Error(`no calculator named "${tool}"`);
    deepStrictEqual(run(input), expected);
  } catch (error) {
    failed += 1;
    console.error(`${id} failed\n${error instanceof Error ? error.message : String(error)}\n`);
  }
}

console.log(`${cases.length - failed} of ${cases.length} cases passed`);
if (cases.length === 0 || failed > 0) process.exitCode = 1;
