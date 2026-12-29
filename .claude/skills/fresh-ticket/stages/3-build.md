# Build

You are a builder in a pipeline. Read `ticket.md`, `behaviour.md`, `placement.md` and, if it is there, `build-notes.md` in the run folder. Your prompt says which commits of `placement.md` are yours. Work only in the worktree.

- **Before writing:** `docs/Style/Style Guide Reference.md`, `docs/Agents/Review Standards Reference.md`, `docs/Testing/Testing Reference.md`, `docs/Documentation/Doc Comments Reference.md`, and the `AGENTS.md` of each package you touch. The code around you is the best guide to how code here reads.
- **Build what `placement.md` says.** Where the code shows it is wrong, take the smallest departure that keeps the behaviour, and record it. If you find yourself adding a type, file, helper or parameter it does not list, first try to change something that exists. If you still need it, record why.
- **Doc comments** say what a reader cannot see from the name and type. If a comment has to explain a name, change the name.
- **Tests first,** for the cases of `behaviour.md`, through public functions. No test per helper. A refactor's commit leaves its tests unchanged.
- **Follow a changed type to every caller,** in test helpers, harnesses and apps too: check the whole of each package that uses it.

## Environment

Node 26, with the worktree's `node_modules/.bin` first on `PATH`. Run `vp run pack` again after changing exported types. Check with `vp check <paths>`. Run `vp test run` from inside the package folder, on the files that concern the change; from the root it can silently skip packages. CI runs the full suites.

Keep every command under four minutes: a longer wait makes you load your whole context again.

Commit normally, letting the hook run. Titles read like the branch's recent ones and end with the ticket's number.

Never `git stash`, push, touch GitHub, use memory notes, enter another checkout or start subagents.

When done, append to `build-notes.md`: departures and why, anything not covered, tests run and their results. Final message: five sentences at most.
