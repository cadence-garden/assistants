// Answers commands of the installed Gardener inside this one process, for tests that ask many hundreds of them.
// The parent starts it with fork (answers.cjs). It is only for commands that read: `role`, `conduct`, `roles`.
// Each call loads the command file anew under its own address, so its flags and notes start fresh;
// the library behind it stays loaded, which is where the time goes.
import {pathToFileURL} from 'node:url';

const [, , bin] = process.argv, address = pathToFileURL(bin).href;
let text = '', calls = 0;
process.stdout.write = piece => { text += piece; return true; };
process.stdout.setMaxListeners(0); // the command file adds one listener per call
const leave = process.exit;
process.exit = code => { throw Error(`the command called process.exit(${code ?? ''})`); };
process.on('disconnect', () => leave(0));
process.on('message', async ({id, args, mode}) => {
  const before = Object.fromEntries(Object.keys(mode).map(name => [name, process.env[name]]));
  text = ''; process.exitCode = undefined; process.argv = [process.execPath, bin, ...args]; Object.assign(process.env, mode);
  let error;
  try { await import(`${address}?call=${++calls}`); } catch (e) { error = e.stack || String(e); }
  for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  const status = process.exitCode ?? 0; process.exitCode = undefined;
  process.send({id, stdout: text, status, error});
});
