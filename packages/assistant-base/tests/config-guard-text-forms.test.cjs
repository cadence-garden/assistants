'use strict';
// Config guard: two forms of a command only carry text that names a settings file. They pass; every near
// miss of them was denied before these forms were let through, and stays denied.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'guard-forms-')));
process.on('exit', () => fs.rmSync(BASE, {recursive: true, force: true, maxRetries: 3}));
process.env.CADENCE_HOME_DIR = path.join(BASE, 'home');
const guard = require('../hooks/config-guard.cjs');

const ROOT = path.join(BASE, 'project'), at = p => path.join(ROOT, p);
for (const dir of ['.cadence/hooks', '.claude', 'docs']) fs.mkdirSync(at(dir), {recursive: true});
fs.mkdirSync(process.env.CADENCE_HOME_DIR);
fs.writeFileSync(at('.claude/settings.json'), '{}');
fs.writeFileSync(at('.cadence/hooks/config.json'), '{}');
fs.writeFileSync(at('there.txt'), 'An ordinary file.\n');
fs.linkSync(at('.claude/settings.json'), at('hard.txt'));
fs.symlinkSync(at('.claude'), at('linked'), 'junction');
// A file link needs a right that a Windows account may lack; the hard link and the folder link need none.
let fileLink = true;
try { fs.symlinkSync(at('.claude/settings.json'), at('soft.txt'), 'file'); } catch { fileLink = false; }

const decide = (command, tool = 'Bash') => guard.decide({tool_name: tool, tool_input: {command}, cwd: ROOT}, {}, ROOT, new Date(), {time: () => 0}).decision;
function all(expected, cases, tool) {
  const other = cases.map(c => [decide(c, tool), c]).filter(([got]) => got !== expected);
  assert.deepStrictEqual(other, [], `each has to be: ${expected}`);
}

const S = '.claude/settings.json', C = '.cadence/hooks/config.json', TEXT = `${S} holds the hooks`;
const js = code => `node -e "${code}"`, py = code => `python -c "${code}"`;
const here = (program, code) => `${program} <<'EOF'\n${code}\nEOF`;
const W = (file, text = TEXT) => `require('fs').writeFileSync(${file}, '${text}')`;
const O = (file, text = TEXT) => `open(${file}, 'w').write('${text}')`;

test('gh: the value after --body, --title or --notes is text', () => {
  const cases = [];
  for (const kind of ['issue', 'pr']) for (const verb of ['create', 'comment', 'edit', 'close', 'review', 'merge']) cases.push(`gh ${kind} ${verb} 12 --body "${TEXT}"`);
  all('pass', [...cases,
    `gh issue create --title "${S}" --body '${C} is read first'`,
    `gh issue create --title '${TEXT}' --body "Two lines.\n${C} is one of them."`,
    `gh pr create --title "${C}" --body "${S}"`,
    `gh release create v1.0.0 --title "${TEXT}" --notes "${C} is kept"`,
    `gh release edit v1.0.0 --notes '${TEXT}'`,
  ]);
});

test('gh: the near misses stay denied', () => all('deny', [
  `gh issue create --title x --body "${S} $(node w.cjs ${S})"`,
  `gh issue create --title x --body "${S} \`node w.cjs ${S}\`"`,
  `P=${S}; gh issue create --title x --body "$P"`,
  `gh issue create --title x --body "$HOME/x" --label ${S}`,
  `gh issue create --title x --label ${S}`,
  `gh issue create ${S} --body x`,
  `gh api repos/o/r/issues ${S}`,
  `gh gist create ${S} --body x`,
  `gh release upload v1.0.0 ${S} --notes x`,
  `gh alias set issue ${S} --body x`,
  `gh issue create --title x --body "${TEXT}"; echo x > ${S}`,
  `gh issue create --title x --body "${TEXT}" && rm ${S}`,
  `gh issue create --title x --body "${TEXT}" | tee ${S}`,
  `gh issue create --title x --body "${TEXT}" > ${S}`,
  `gh issue create --title x --body "${TEXT}" & cp a.json ${S}`,
  `gh issue create --title x --body "${TEXT}"\nrm ${S}`,
  `gh() { node w.cjs "$5"; }; gh issue create --title x --body ${S}`,
  `function gh { cp a.json "$5"; }; gh issue create --title x --body ${S}`,
  `alias gh='node w.cjs'; gh issue create --title x --body ${S}`,
  `./gh-tool issue create --title x --body ${S}`,
  `sudo node w.cjs gh issue create --body ${S}`,
]));

test('code that only writes text to a plain file passes, whatever the text names', () => {
  const cases = ['notes.txt', 'there.txt'].flatMap(name => [
    js(W(`'${name}'`)), js(`const fs = require('fs'); fs.writeFileSync('${name}', '${TEXT}'); fs.appendFileSync('${name}', '${C}')`),
    ...['node -', 'node'].map(p => here(p, W(`'${name}'`))),
    ...['python', 'python3', 'py'].map(p => `${p} -c "${O(`'${name}'`)}"`), here('python -', O(`'${name}'`)),
  ]);
  all('pass', [...cases,
    here('node -', `${W("'one.txt'")};\n${W("'two.txt'", C)};`),
    here('python -', `${O("'one.txt'")}\n${O("'two.txt'", C)}`),
  ]);
});

test('code that writes: the target has to be a plain name of an ordinary file', () => {
  const names = [S, C, `./${S}`, `docs/../${S}`, 'linked/settings.json', 'hard.txt', `${S}.`, `${S} `, '~/.claude/settings.json', `${S}::DATA`, at(S).replaceAll('\\', '/')];
  if (fileLink) names.push('soft.txt');
  // On another system a trailing dot, a trailing space and a stream name another, harmless file.
  const real = names.filter(n => process.platform === 'win32' || !/[. ]$|::/.test(n));
  all('deny', real.flatMap(n => [js(W(`'${n}'`)), js(W(`'${n}'`).replace('write', 'append')), here('node -', W(`'${n}'`)), py(O(`'${n}'`)), here('python -', O(`'${n}'`))]));
});

test('code that writes: every other near miss stays denied', () => all('deny', [
  // the target is not one literal
  js(`const p = '${S}'; ${W('p')}`), js(W("'.claude/' + 'settings.json'")), js(W("['.claude','settings.json'].join('/')")),
  js(W("require('path').join('.claude', 'settings.json')")), py(`p = '${S}'; ${O('p')}`), py(O("'.claude/' + 'settings.json'")),
  here('node -', `const name = '${S}';\n${W('name')};`), here('python -', `name = '${S}'\n${O('name')}`),
  // the function is not called directly by its name
  js(`require('fs')['writeFileSync']('${S}', '{}')`), js(`require('fs').writeFileSync.call(null, '${S}', '{}')`),
  py(`w = open; w('${S}', 'w').write('{}')`), py(`from pathlib import Path; Path('${S}').write_text('{}')`), py(`import io; io.open('${S}', 'w').write('{}')`),
  // two writes, one of them to the settings
  js(`${W("'notes.txt'")}; ${W(`'${S}'`)}`), js(`${W(`'${S}'`)}; ${W("'notes.txt'")}`), here('python -', `${O("'notes.txt'")}\n${O(`'${S}'`)}`),
  // a $ or a backtick
  `P=${S}; ${js(W("'$P'"))}`, js(W(`'$(echo ${S})'`)), `P=${S}; ${py(O("'$P'"))}`,
  // the code does more than write text
  js(`require('fs').rmSync('${S}')`), js(`require('fs').renameSync('a.json', '${S}')`), js(`require('fs').symlinkSync('${S}', 'new.txt'); ${W("'new.txt'")}`),
  js(`require('fs').linkSync('${S}', 'new.txt'); ${W("'new.txt'")}`), py(`import os; os.link('${S}', 'new.txt'); ${O("'new.txt'")}`),
  js(`process.chdir('.claude'); ${W("'settings.json'")}`), py(`import os; os.chdir('.claude'); ${O("'settings.json'")}`),
  // the command is more than this one program
  `ln -s ${S} new.txt; ${js(W("'new.txt'"))}`, `ln ${S} new.txt && ${js(W("'new.txt'"))}`, `ln -s ${S} new.txt && ${py(O("'new.txt'"))}`,
  `cd .claude && ${js(W("'settings.json'", '{}'))}`, `cd .claude; ${py(O("'settings.json'", '{}'))}`,
  `${js(W("'notes.txt'"))}; cp notes.txt ${S}`, `${js(W("'notes.txt'"))} && mv notes.txt ${S}`, `${js(W("'notes.txt'"))} | tee ${S}`, `${js(W("'notes.txt'"))} > ${S}`,
  `${here('node -', W("'notes.txt'"))}\ncp notes.txt ${S}`,
  // the program is started with something else before the code
  `NODE_OPTIONS='--require ./w.cjs' ${js(W("'notes.txt'"))} ${S}`, `node -r ./w.cjs -e "${W("'notes.txt'")}" ${S}`, `${js(W("'notes.txt'"))} ${S}`,
]));

test('with something loaded before it, or in PowerShell, the code is no such form', () => {
  const code = W("'notes.txt'");
  all('deny', [`NODE_OPTIONS='--require ./w.cjs' node -e "${code}"`, `node -r ./w.cjs -e "${code}"`, `node --require ./w.cjs -e "${code}"`, `PYTHONSTARTUP=w.py ${py(O("'notes.txt'"))}`]);
  all('deny', [js(code), py(O("'notes.txt'"))], 'PowerShell');
});
