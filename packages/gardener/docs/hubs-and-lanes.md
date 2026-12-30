# Hubs and lanes

A way to keep several tasks apart when they run side by side. It is a habit of working, not a
feature that you switch on.

## What it is

- A **hub** is a lasting chat with the Gardener, for one kind of work or one product. There the
  Gardener decides, hands out work and collects the results; the chat stays short. You talk to the
  hub.
- A **lane** is a short-lived helper for one bounded task, in a chat of its own or in the
  background. It does the task, returns the result to its hub and is closed.

This helps when several tasks run at once, or when one long chat has begun to lose the thread. For
one small task it costs more than it brings: every lane has to be briefed and its result checked.
Then just ask the Gardener.

## How it works

Say you look after a website, and three things are due: new texts, a price table and broken links.

1. You tell the Gardener: "This chat is the hub for the website. Give each of the three tasks to a
   helper of its own, have each result checked by somebody who did not make it, and publish
   nothing."
2. The hub writes a brief for each lane: the goal, what counts as done, what it may touch, and where
   the result goes. Two lanes should never change the same files at the same time.
3. The lanes work. Their questions should go to the hub, not to you.
4. The hub has each result checked. The rule: **whoever builds does not accept.** What fails goes
   back to its lane.
5. The hub reports to you once, for all three, and closes the lanes. The hub stays for the next
   task.

## Critical points

**What the program does, and what is only a habit**

| The installed Gardener's program does this | This is a habit; the assistants are only asked to keep it |
|---|---|
| Gives the hub the opening lines for a brief; they mark the reader as a helper | Which chat is a hub, and what it is for |
| Has a command, `delegate-task`, that records a task handed out and refuses one with missing parts | Using that command: a helper started without it is not in the record |
| For a recorded task, accepts a result only when evidence is named for every point, and stops after a set number of corrections (3 unless the task says otherwise) | That the one who checks is not the one who built: the program does not test this |
| Only with the [hooks](../README.md#hooks) registered in Claude Code: stops a marked helper from asking you, and lets assistants message each other only with a filled form, a "card" | Keeping two lanes off the same files, keeping the hub short, closing lanes |

- **The program has no command for hubs or lanes.** If the Gardener does not know the words,
  describe what you want, as in step 1.
- **The Gardener does not open chats by itself.** The app you use does that, if it can. If it
  cannot, the hub does the tasks one after the other, or you open a chat and give it the brief.
- **A lane should have no more rights than its hub:** what the hub may not do, it may not have a
  lane do. This too is a rule for the assistants.

## Read on

- [Working with the Gardener](../README.md#working-with-the-gardener): give a task, follow it, get
  it back
- [Questions from delegates](../README.md#questions-from-delegates): how a helper's question is
  handled, in detail
- [Hooks](../README.md#hooks): what is enforced, and how to register it
- Not answered here? Ask the Gardener.
