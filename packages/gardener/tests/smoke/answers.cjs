'use strict';
// Many answers of the installed Gardener without a new Node.js for each: a few processes that stay
// (one-process.mjs), each with one call at a time. Close it at the end, or the test never ends.
const path = require('node:path');
const {availableParallelism} = require('node:os');
const {fork} = require('node:child_process');

const command = root => path.join(root, 'node_modules', '@cadence-garden', 'gardener', 'bin', 'cadence-gardener.mjs');
function answers(root, env, size = Math.min(4, availableParallelism())) {
  const waiting = [], open = new Map(), idle = [], all = [];
  let next = 0, broken = null;
  const fail = error => { broken ??= error; for (const {reject} of [...open.values(), ...waiting.splice(0)]) reject(broken); open.clear(); };
  const give = () => { while (idle.length && waiting.length) { const job = waiting.shift(); open.set(job.id, job); idle.pop().send({id: job.id, args: job.args, mode: job.mode}); } };
  for (let i = 0; i < size; i++) {
    const child = fork(path.join(__dirname, 'one-process.mjs'), [command(root)], {cwd: root, env, execArgv: []});
    child.on('message', ({id, error, ...answer}) => {
      const job = open.get(id); open.delete(id); idle.push(child);
      if (error) job?.reject(Error(job.args.join(' ') + ': ' + error)); else job?.resolve(answer);
      give();
    });
    child.on('error', fail);
    child.on('exit', code => fail(Error(`a process of the answers ended with ${code}`)));
    all.push(child); idle.push(child);
  }
  return {
    size,
    ask: (args, mode = {}) => broken ? Promise.reject(broken) : new Promise((resolve, reject) => { waiting.push({id: next++, args, mode, resolve, reject}); give(); }),
    close: () => { broken ??= Error('the answers are closed'); for (const child of all) if (child.connected) child.disconnect(); }
  };
}
module.exports = {answers, command};
