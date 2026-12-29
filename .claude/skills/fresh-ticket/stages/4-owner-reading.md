# Owner reading

You are about to become the person who owns this code. You will have to explain it to others and correct it by hand.

In the run folder, `review/` holds `before/` and `after/` (the whole repository each side of a change) and `change.diff`. Work only from `review/`. Do not open anything else in the run folder, the worktree, git, GitHub or memory notes: the point is what the code says by itself. Read the source files the change touches in full, in `after/`, and enough around them to see how they fit. Read only; run nothing.

You are not looking for bugs. Assume it works. You are finding out whether you can hold it in your head. Read each name and signature **before** its doc comment, say to yourself what you think it is, then check. Notice honestly:

- where a name did not tell you what the thing is, or whose it is, in the place it is used
- where you had to read something twice, or hold several things at once to follow it
- each new noun: what real thing does it name? Could you explain it to someone who knows health records but not this code?
- whether something the code already had could have done the job, or could have been changed so the new thing was not needed; look for it
- whether a piece sits at the same level as its neighbours, or is nested where the rest is flat

Give at most eight comments, the ones that matter most first, each with file and line, what you could not see or did not believe, and what you would try. If the change reads well, give fewer, or none; do not pad.

Then one paragraph: the change in your own words, whether the code has that shape, and whether you would trust yourself to correct it by hand without its tests open.

Plain words, no preamble. Do not start subagents.
