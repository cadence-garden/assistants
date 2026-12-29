# Publisher v1 limitations

Publisher takes over many checks for you, but not all. This page names what it
does not check, so that you can look at it yourself.

**Keep every run directory private.** It holds the whole request, also when
the request was refused. The same goes for the project, its settings, the
authorization records and all run files. Never put credentials or key material
in a request.

## Permission and recovery

- Who wrote the sender and grantor records is not checked. Decide yourself who
  may write these files.
- The real-mode switch is read at the start, and its expiry is checked when a
  write begins. Neither is checked again during the attempt. To stop a running
  attempt, stop the program. Then look at the discussion: the comment may already
  be there.
- Each switch is used up by its request, also when the request is refused
  later. This is recorded in the state directory only. A refusal by the switch is
  told to the calling program only, without a callback.
- A changed body needs a new request ID and a new switch. Under the old ID it is
  refused, and the switch counts as used.
- With `again`, only the mode is compared. That the directory belongs to the
  same request is not checked. Look at it yourself.
- After an interruption an expired switch is not accepted, even to finish the
  work. Look at the provider first, by reading only.
- A new request ID is a new request. Comments made under an earlier ID are not
  looked for. Look at the discussion yourself before you send again.
- `in-doubt` is not cleared up in every case. The same request can answer it
  again, even if the comment was found meanwhile. It can also come when nothing
  was sent. Look at the discussion yourself.
- When two attempts run side by side, the named holder is not always the
  latest. Ask again with the same request.
- Some storage failures end without a callback. If none arrives, look at the
  run directory and the discussion.
- That a custom environment uses the same mode for platform and trail is not
  checked. Use the supplied connector, which does this for you.
- Which terms list was used is not in the check record. The option `termsFile`
  names another list in real mode too. Look at your options yourself.
- An early configuration error is reported to the caller only. It is not in
  the check record.

## Content and evidence

- The secret scan knows common forms of tokens and private keys. Other forms
  are not checked. Read the content yourself before you send it.
- The scan can also refuse harmless text. Reword it in that case. Unusual text
  can take longer to scan.
- Local paths and email addresses are checked in callbacks, not in the comment.
  Look through the comment body yourself.
- The callback filter compares fixed terms only. Patterns in your terms list
  are checked by the connector, so keep the connector in place.
- Whether the terms list has the right entries, or any at all, is not checked.
  Look at the list and its source yourself.
- The trail checks the form of its fields, not their meaning. Use it only
  through a full request, which checks the content first.
- Not every value reaches the trail. A name with spaces and an empty receipt are
  left out. Read `left_out` before you rely on an entry.
- An older gap that is no longer found is named under `old_gaps` only. Look
  there too.
- In questions the values are cleaned, the field names are not. Look at a
  question before you pass it on.
- An interim message can name the computer and the process. Look at it before
  you pass it on.
- That the callback of a completed write arrived is not certain, and the notes of
  the result do not always say so. If it is missing, look at the trail and the
  discussion.
- A field that stands twice in a profile is not reported. The last one counts, and
  the others are not scanned. Look through the profile yourself.
- Content files are not locked. Leave them unchanged while an attempt runs.
- Changes made to a profile by two writers at the same time are not brought
  together. Let one writer change it.
- The profile names an instruction file, but that file is not part of this
  distribution. Use the [connector contract](program/connect/card.md).

## Readback and notifications

- A lookup reads up to 100 comments, and the connector has a page limit of its
  own. Longer discussions are not searched to the end, and publishing there can
  stop. Look at them yourself.
- If somebody edits the comment later, Publisher may not recognise it. Look for
  it yourself before you send again.
- Which errors of a provider are ambiguous is not known to Publisher. A custom
  port must name them.
- After an interruption a callback can lack the address or the digests, or
  mention an interim message that never arrived. Compare the trail and the
  comment before you act on it.
- After a lost route or a failed delivery, messages are not brought into order.
  Questions can come twice or stay open, answers can come twice, and an older
  failure can arrive after a success. The trail and the comment show what holds.
- A question or an interim message that could not be stored is not always tried
  again. Read the result itself, also when nothing was asked.
- A result held for want of a route stays in the notes of every later start, also
  after it is settled. Look at the callbacks to see what is still open.
- An invalid callback route can hold back the short answer too. Check the route
  before you start.
- That a request ID is used only once is up to you. Different requests with the
  same ID can disturb each other's receipts.
- A later correction is not sent anew in every case. It can stand in the
  recovery results only. Look there after an interruption.
- Responses and questions are written to local files. Delivery to another
  service is not part of the connector.

The included lower-level units contain code for other operations. The supplied
profile and connector support issue comments only. Do not use them to create
issues, push commits or tags, merge changes or publish releases. For these
operations some things are not checked, for example the messages of other people's
commits in a rebase merge, the form of the earlier head of a push, and the
readback of an issue without expected values.
