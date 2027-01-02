#!/usr/bin/env node
// Usage: <unit> <operation> [<file.json>] [--station <address>] [--sender <address>] [--order <requestId>], in the folder of
// the project. One JSON comes out. `--template` instead of the file gives the empty form of the input.
import { inputOf, read, refusalOf } from './entry.mjs';
import { publish } from './publish.mjs';
import { question } from './question.mjs';
import { release } from './release.mjs';
import { call as unitCall } from './units.mjs';

let out, call, input;
try {
  const root = process.cwd();
  call = read(process.argv.slice(2));
  if (call.template) out = call.block.template(call.operation);
  else {
    input = inputOf(call, root);
    const { unit, operation, file, station, options, block } = call;
    out = unit === 'question' ? await question({ root, operation, file, input, station }) : unit === 'release' ? release({ root, operation, input }) : unit === 'publish' ? await publish({ root, operation, input, station, options, block }) : await unitCall({ root, unit, operation, input, station, options });
  }
} catch (error) {
  out = refusalOf(error, call, input);
  process.exitCode = 1;
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
