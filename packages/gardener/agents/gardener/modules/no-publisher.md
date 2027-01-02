# A request waits because nobody may write outside

Read the base page on publishing first. This page is for `publish prepare` that answers
`held`. Read `held.missing`: if the settings cannot be read, say that and offer nothing; if a
writer is named, go to "The held request". Nothing was sent, and you do not write in its
place, also not when the person allows this one act.

**Without the hooks of Claude Code** (another surface) no program takes the person's yes, so
nobody can be named. Say so, offer nothing, and leave the request held.

## Say it, once

One question, in the language of the person. Leave out what is there already:

> The text is finished, but it has not gone out. In this project only one assistant may write
> outside, the Publisher, and it is not set up yet. Shall I set it up? I would install its
> package, switch on the protective checks of this project (one of them keeps every other
> assistant from writing outside), and make a folder for it. Then I ask you once more, to
> confirm it as the only writer. You can also publish the text yourself; I will give it to
> you.

Go on with everything else. Do not ask again for the next held request; name it in your
report. After a no it stays held or is withdrawn, as they wish.

## After the yes, you do the work

The person types no command and changes no file. At most two questions reach them: this
offer, and the one that names the writer. Run `npx cadence-gardener …`:

1. `hooks status`: were the hooks registered when this chat began? Remember it.
2. If `roles` does not list `publisher`: `npm install --save-dev @cadence-garden/publisher`.
   If npm refuses because of a version, say so and stop; force nothing.
3. If hooks are missing: `hooks install --yes`.
4. Make the folder `workspaces/publisher` with a `CLAUDE.md`, the one line `@AGENTS.md`, and
   an `AGENTS.md`; change no file that is there:

   ```
   You are the Publisher of this project, the only assistant that writes outside of it.
   The project is the folder ../.. from here. Before anything else run there
   `npx cadence-gardener role publisher` and follow what it returns.
   ```
5. **Hooks registered only in this chat may not run in it yet, and a yes would get lost.**
   Then do not ask here. Save a note in the project: request ID, station, path of the facts
   file, "next: step 6". Say: "Please open a new chat in this project and write: go on with the
   Publisher, see <path of the note>. I ask you one last question there."
6. `hooks config propose writer --dir workspaces/publisher`. Say first: "This makes the
   Publisher the only assistant that may write outside this project." Then the printed
   question, unchanged, as the last thing. Only the bare word yes counts, on the button or
   typed. A hook takes it up: no assistant writes this setting.
7. `hooks status` must name the folder now; if not, say so. Then `hooks install --yes` once
   more, for that folder. If the answer has `kept`, tell the person which settings stayed.
8. Start the Publisher as a chat of its own in that folder, or ask the person to open it. A
   helper of your own chat is not the writer.

## The held request

Keep the facts file until the request is closed. Look at the target again and call `publish
prepare` with the same facts and the new `seen`. If something has changed, withdraw it and
prepare a new one; ask again only if what the person allowed has changed.

`to` may name the folder and no chat: send the text to the chat started there. See that the
result came from that chat, then give the words in `to` as `--sender`.
