# Publisher

Publisher handles one authorized comment on a GitHub issue. It checks the request,
looks for an existing comment with the same marker, and compares the returned
comment with the supplied body. It keeps the result and any questions in local
files for the caller. The supplied connector supports no other write operation.

**The profile starts unproven.** This source tree contains no active account,
authorization or permission to publish. Read the [known limitations](known-issues.md)
before connecting it to a project.

## Check a checkout offline

Run these commands from the repository root with Node.js 22 and Python 3 available
as `node` and `python`.

```sh
node assistants/publisher/verify.mjs
node assistants/publisher/program/connect/trials/stop-at-freeze-try.mjs
```

The first command checks the portable file inventory, the pinned Toolshed checker,
the runtime imports and the shape of the GitHub profile. The second runs a
self-contained test with temporary files and simulated command responses.
It exercises the real content checker. Neither command needs GitHub credentials.

**Dry mode alone can still contact GitHub.** The connector normally reads
identity and issue data even in dry mode. Only its comment write is simulated.
The offline test supplies a separate runner for all reads.

## Integrate the connector

1. Read the [connector contract](program/connect/card.md). Keep the source tree
   together with the [Toolshed checker](../../packages/assistant-base/toolshed/payload/skills/publisher/publication-execute/scripts/egress_check.py).
   The checker is resolved relative to the connector. Project settings and state
   belong in a separate, access-controlled working directory.
2. Review the [sample GitHub profile](program/connect/github.json). Publisher
   reads the project's `.cadence/publisher/profiles/github.json` and
   `.cadence/publisher/private-terms.yaml`. Supply a verified identity binding,
   an authorization source directory and a fresh state directory for the request.
3. Build the order with a stable `request_id`, `operation` set to `comment`
   and a target containing `platform`, `place` and `object`. Use
   `markerLine(keyOf({ request_id, operation, target }))` from
   [freeze.mjs](program/freeze/freeze.mjs) as the final line of the body.
   Compute SHA-256 after adding that line. Supply one `content` part with
   `name` set to `body`, a project-relative `path` and its `sha256`.
4. Include the authorization reference in `authorising.source`, the
   `expected_sender` and the `origin` fields `caller`, `executor` and `intent`.
   This profile requires `proving: true`. That flag does not grant permission.
5. Pass the result of `makeWorld(options)` to `makeJoin(env)`. Await
   `start()` to reconcile prior work, then `write(order, route)` for the request.
   The [offline test](program/connect/trials/stop-at-freeze-try.mjs) shows the
   complete call sequence with isolated fixtures.

## Interpret the result

| Status | What to do |
| --- | --- |
| `completed` | Retain the verified address and trail entry. |
| `already-done` | Reuse the existing comment. |
| `stopped` | Check the cause and any earlier attempts before resubmitting. |
| `in-doubt` | Inspect GitHub by reading only. A write may already exist. |
| `accepted-not-read-back` | The provider accepted the write. Verify it before reporting success. |

## Source integrity

This is a portable adaptation of Publisher v1. The checksums in
[integrity.json](integrity.json) cover the files in this distribution except
the manifest itself. The [runtime manifest](program/join/units.json) pins the
ten program units and four supporting files checked before import. Keep byte
content and line endings intact. These checks detect changes relative to a
trusted checkout. They do not authenticate an author or certify a release.
