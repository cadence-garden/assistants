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

- Send the text in `send` to the address in `to` as it stands. `status` prints it again.
- For a push or a merge, `text` is a short note of what goes out, `commit` is the commit, and
  `seen` names the commit that stands there now. The result then explains in `differs` that
  no text was sent.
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

- `done`, `not-done`: the ticket is off; go on with `next`, or mend the reason. After
  `done` look once yourself whether it serves its purpose. `not-done` only if the writer says
  that certainly nothing went out; a plain "failed" is `uncertain`.
- `partial`, `uncertain`: the ticket stays. **Never send it a second time**; the writer
  reads what stands there.
- `question`: answer on the same ticket. Another text is another request.

`withdraw` with `{"requestId", "reason"}` takes it back. If it was sent, it may have gone
out already; only the result says so.
