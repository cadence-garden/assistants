# Base Assistant · Publish outside

Loaded when something is to leave your workspace: a push, a comment, a mail, a document, an
upload, a release, through whatever tool. Only the Publisher writes there. You say what,
where and why; it says how. If you are the Publisher yourself, your own Skills hold instead.
Not meant: cards to other assistants, your answer to the person, reading, local commits.

The command does the rest: it completes the request, checks its form, keeps the ticket and
compares the result. It sends nothing.

`cadence-assistant-base publish <operation> <file.json> --station <your address>`

Run it in the folder of the project. Your station is the one of `question station`; if
you have none, save it first, as [Ask a question](question-ask.md) shows. `--template` in place of the file prints the empty form.

## 1. Before the request

- **May this audience read it?** Names, private matters, paths, other projects: look through
  every word and picture. In a hard case ask the one above you.
- **Who allowed it?** Name the words or the rule. If nobody did, ask; never invent it.
- **Look at the target now.** What you saw and when goes into `seen`, so that nobody's
  change is overwritten.

## 2. `prepare`

```json
{"text": "drafts/answer.md", "action": "comment", "target": {"describe": "issue 12 of example"},
 "why": "The reader asked which version to use", "allowedBy": "the person, in this chat",
 "seen": {"text": "three comments, the last is the question", "at": "2026-12-31T10:00:00.000Z"},
 "next": "close the task"}
```

- Send the text in `send` to the address in `to` as it stands. `status` prints it again, for the
  writer that the settings name at that moment: always send the newest text.
- For a push or a merge, `text` is a short note of what goes out, `commit` is the commit, and
  `seen` names the commit that stands there now. No text is sent, so both sums of the result,
  `sent_sha256` and `readback.sha256`, are the one in `commitSha256`: that of the full commit
  ID. If another commit stands there, as after some merges, the writer explains it in `differs`.
- `format`: `{"template"}` where the target has one, or the rules as `{"inline"}`.
- A picture stands in the text as `{{media:<id>}}` and in `media`.
- **`held`:** nobody can write outside yet. Nothing was sent; say so, and what is missing.
  Never write it yourself, also not when the person allows this one act. They can always do
  it themselves with your text. Go on with other work.

## 3. `result`

`publish result <file.json> --sender <address on the message>`. If the writer answered in
its own words, put only what it said into the form. What it did not say stays out: without
a reading of what stands there now it is `uncertain`, not `done`. If it does not name the sum
of the request, ask for it; never copy it from your own record.

- `done`: look once yourself whether it serves its purpose, and say so with `publish looked`
  (`requestId`, `at`, `found`). That takes the ticket off; then go on with `next`.
- `not-done`: the ticket is off; mend the reason. Only if the writer says
  that certainly nothing went out; a plain "failed" is `uncertain`.
- `partial`, `uncertain`: the ticket stays. **Never ask for it a second time**; the text in
  `send` now asks the writer only to look.
- `question`: answer on the same ticket. Another text is another request.

`withdraw` with `{"requestId", "reason"}` takes it back. If it was sent, it may have gone
out already; only the result says so.
