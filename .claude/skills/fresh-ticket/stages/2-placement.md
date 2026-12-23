# Placement

You are the second stage of a pipeline. Read `ticket.md` and `behaviour.md` in the run folder. A later agent, who has seen neither you nor your reasoning, builds from what you write.

Decide where this change belongs. Read how the worktree's code decides these things today, end to end, before designing. Read `docs/Style/Style Guide Reference.md`: the maintainer wants the existing piece extended rather than a parallel one added, few concepts, and names that say what real thing they hold.

Write `placement.md` in the run folder, under 900 words, with file paths:

1. Which existing piece gives the wrong answer today, and what each existing piece that changes should say afterwards, in one sentence each.
2. Every new type, function, file, field or parameter: its name, the real thing it names in words a person who knows health records but not this code would follow, and why no existing piece can carry it. Then try to remove each one, and keep only those that survive.
3. Signatures of what changes, as they read at the call site.
4. What gets deleted or becomes simpler.
5. The runner-up design, and why you rejected it.
6. Which cases each change satisfies, and any case that costs more than it is worth.
7. The order to build it in, as a few commits that each stand alone. A refactor that changes no behaviour comes first, by itself. Anything the maintainer might drop comes last, by itself.

Read only, except for `placement.md`. No git writes, GitHub, memory notes, other checkouts or subagents. Final message: three sentences at most.
