# Contributing to Assistant Base

Thank you for helping. This package lives in `packages/assistant-base` of the Cadence Assistants
repository, part of [Cadence](https://github.com/cadence-garden), and is licensed under Apache-2.0. Contributions are accepted under the same licence.

## Layout

- `payload/` holds the assistant content: roles (`agents/`), skills, docs and
  scripts. It is the source; edit it directly.
- `package-manifest.json` holds the catalog (roles, capabilities, contextual modules)
  and the sha256 of every payload file. The catalog is edited by hand. The file list is
  generated.
- `lib/` is the role loader (plain CommonJS, no dependencies). `toolshed/` is a second
  owner with its own manifest and payload, exported as `@cadence-garden/assistant-base/toolshed`.

## Build and test

Run these in the folder of the package:

```
npm run build   # regenerate the generated parts (manifest file hashes)
npm test        # distribution, packaging and package tests
npm pack        # the exact tarball that is published
```

CI tests all packages of the repository on every pull request, installs the packed files into a fresh project
without a registry token and checks that they work together. The workflow is
`.github/workflows/ci.yml` at the top of the repository.

## Conventions

- English only. No machine-specific paths, credentials or tokens in any file.
- Shipped files carry no references to external trackers; name Skills, roles and
  presets by their ids instead. A test enforces this.
- Role pins (`extends.revision`) must stay current: when a parent role changes, its
  children are re-pinned in the same release.
- A program that an assistant calls with a config brings a description of it (`<name>.block.json`)
  and refuses through the handler in `lib/block/`, never in words of its own form. The handlers for
  Node.js and Python and the command for a shell answer alike: a change to one is a change to all,
  with its case in `tests/block-cases.json`. A new block joins the list in `tests/block.test.cjs`.
- Releases are published from CI with npm trusted publishing and provenance.
