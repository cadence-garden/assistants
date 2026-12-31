# Publisher

The one assistant of a [Cadence](https://github.com/cadence-garden) project that writes outside of it: issues,
comments, boards, pull requests and documents. Every other assistant sends it a request. It checks the request, writes,
reads the result back and keeps a trail.

## What is in it

- The role `publisher`, and the role `instance-crud`, which only the Publisher calls.
- Their Skills: prepare a draft, publish, save a document, learn a new target, and one careful write at a time.
- A check that stops a text with a word from your private list before it goes out.

The rules about who may write, the form of a request and the program that checks it stay in
`@cadence-garden/assistant-base`. They protect a project also without this package.

## Install

You need Node.js 22 and Python 3.11 or newer with PyYAML.

```
npm install @cadence-garden/assistant-base @cadence-garden/publisher
```

**Do you use Agentic Scrum?** Then you have this package already: Agentic Scrum brings it. The Gardener alone has no
Publisher; a process of your own gets it as shown [below](#use-it-in-your-own-process).

**Until Assistant Base 0.5** the two roles were part of Assistant Base. This version needs 0.6 or a later 0.6.

## A first call

Check a text before it goes out. Nothing is sent. Save this as `card.json`:

```json
{"title": "Our first release", "body": "It is ready."}
```

```
npx cadence-assistant-base python node_modules/@cadence-garden/publisher/payload/skills/publisher/publication-execute/scripts/egress_check.py card.json --terms .cadence/publisher/private-terms.yaml
```

The answer has `"status": "clear"`. It also says `"terms_list": "absent"`: there is no private list yet, so no word was
looked for, and nothing can be stopped.

**Make the list before the Publisher writes for the first time.** Copy the
[example](payload/skills/publisher/publication-execute/templates/private-terms.example.yaml) to
`.cadence/publisher/private-terms.yaml` and add your words. The Publisher reads the list only there.

## Use it in your own process

Your process is a package of its own. It needs a folder `payload/` for its files and a `package-manifest.json` that lists
them. To begin, leave the folder empty and write `{"files": []}` into the manifest. Then name this package as a
dependency, beside Assistant Base, in the `index.cjs` of your process:

```js
const {createPackage} = require('@cadence-garden/assistant-base/resources');
module.exports = createPackage({
  directory: __dirname,
  dependencies: [require('@cadence-garden/assistant-base'), require('@cadence-garden/publisher')]
});
```

## Licence

[Apache-2.0](LICENSE). See [NOTICE](NOTICE).
