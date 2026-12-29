# GitHub issue comment connector

Use `makeWorld(options)` to prepare the environment for `makeJoin(env)`.
The connector calls `checkWorld` before returning. An invalid configuration
raises `world-refused` with a check identifier.

## Required inputs

| Option | Meaning |
| --- | --- |
| `root` | Project directory holding the profile, terms list and comment body. |
| `state` | New, empty working directory for one request. Use `again: true` only for the same request and mode. |
| `mode` | Explicitly choose `dry` or `real`. |
| `binding` | Expected Git `name` and GitHub `account`. Both are checked against the active identity. |
| `sources` | Protected directory of independently verified authorization records. |
| `switchFile` | Required in real mode. The approved record names one request, target, operation, content digest, grantor and expiry. |

The optional `run` and `termsFile` overrides are for isolated tests. Never
accept them from a request. Git, an authenticated GitHub CLI and Python must
be available for normal connected use.

## Authorization and checks

The caller is responsible for authenticating the sender and protecting the
approval files. The source record has `sender`, a Boolean `withdrawn` and
a `line` of the form `may comment <owner/repo> issue <n> at <sha256>`.
Free-form text cannot grant authority. The joining program checks the separate
one-use switch in real mode. See [limitations](../../known-issues.md) for
the exact scope of that protection.

The connector checks the state directory, trail location, mode, switch
availability and identity. It records completed checks in `checks.json`.
The only supported write is a GitHub CLI issue comment. Permitted reads cover
repository API routes, the active account, the Git user name and Git trailers.

Before either reading literal terms or checking content, the connector verifies
the [Toolshed script](../../../../packages/assistant-base/toolshed/payload/skills/publisher/publication-execute/scripts/egress_check.py)
against SHA-256 `df8ab58b40201b0e4fc73313f2115ab095e2f526fad21b7dab8d8761e4120b86`.
Only a clear result with a present terms list passes. The connector also checks
for token and key patterns. Callbacks and questions go to local files and pass
through the content check. Protect all state files as sensitive.

## Reading the evidence

The connector reads the issue, a bounded list of its comments and an individual
comment by its returned address. A missing or inaccessible target can give the
same response. The profile treats that result as ambiguous. Readback compares
the body after normalizing line endings and removing one final newline.

Each request uses a separate `trail.jsonl`. Its entries include a timestamp,
request key, operation, platform, method, content digest, entry ID and any
available readback evidence. Invalid optional values are omitted and a required
value can be null. Review `left_out` before relying on a record. The connector
never appends to the project's live trail.
