# Contributing to Cadence Assistants

Thank you for helping. This repository is part of [Cadence](https://github.com/cadence-garden)
and is licensed under Apache-2.0. Contributions are accepted under the same licence.

## Layout

- `packages/assistant-base/` is the shared runtime. Its
  [own page](packages/assistant-base/CONTRIBUTING.md) explains its inside.
- `packages/gardener/` is the Gardener. Its
  [own page](packages/gardener/CONTRIBUTING.md) explains its inside.
- `packages/publisher/` holds the Publisher: its two roles and their Skills. After a change run
  `npm run build`; it writes the sums of the files into the manifest.
- The other folders in `packages/` are the profession templates. They are generated
  from `profession-templates.json` by `scripts/build-professions.cjs`: change the list
  and run `npm run build`, never the files.
- `assistants/publisher/` is a small connector of the Publisher, for one comment on a GitHub issue. It
  is delivered as source with its own checksums. Read its [README](assistants/publisher/README.md) before a change.
- `scripts/` holds the checks of the whole repository, `tests/` the tests of the
  packages together.

## Build and test

Use Node.js 22 and Python 3. In a clean checkout, at the top of the repository:

```
node scripts/ci-prepare.cjs   # install the packed sources for the tests
npm run build                 # regenerate the templates and the generated parts of the packages
npm test                      # all package tests, the Publisher checks, the composition
```

CI runs these tests on Linux and Windows. It also checks
identity, licences, checksums and the packed content, and tries the Gardener in a
fresh project, alone and with Agentic Scrum (see `.github/workflows/ci.yml`). You need to run
nothing on your own computer: CI runs every test of this repository, also the slow ones. A pull
request runs the tests of the packages that it changes, not of all that depend on them: they get a new
version only by a change of their own. Who names an exact version, such as the Gardener with Assistant Base, is
tested too. The page of the run names what is left out; `main` runs everything (`scripts/ci-plan.cjs`). The required jobs always run; `test-windows` and `scrum`
stand for the jobs that may be left out (`scripts/ci-gate.cjs`).

A change that needs both repositories uses the same branch name in each of them; CI then tries
the two branches together (`scripts/pick-pair.cjs`). Merge the one here first and the other right
after it. In between, `main` is still tested with the branch of the other side.

## Work with the Gardener

`npm ci` at the top installs the released Gardener for work in this repository. It is not the code
under test. The tests above need a clean checkout: run them in a second one, or leave them to CI.

## Conventions

- English only. No machine-specific paths, credentials or tokens in any file.
- Shipped files carry no references to external trackers; name Skills, roles and
  presets by their ids instead. A test enforces this.
- Role pins (`extends.revision`) must stay current: when a parent role changes, its
  children are re-pinned in the same release. An unchanged profession
  template keeps the revision of the base that it was built on (`baseRevision` in the list). A
  changed one needs the present revision, a new version and its earlier revision in the list;
  the build asks for all three.
- Each npm package has its own version. Releases are published from CI with npm
  trusted publishing and provenance.
- Before a release, CI tries two things with a registry of its own, without publishing: the way of
  the release for every package (`scripts/release-rehearsal.cjs`), and new projects made by the
  instructions of the last release and of this commit (`scripts/new-project.cjs`).
