# Defect reading

Review a code change. In the run folder, `review/` holds `before/` and `after/` (the whole repository each side of the change) and `change.diff`; `behaviour.md` says what the change is meant to do. Open nothing else in the run folder, and no worktree, git, GitHub or memory notes. Read only; run nothing.

Trace every row of `behaviour.md`'s table, and everything it says must not change, through the code. Then review the diff for correctness bugs, violations of the repository's documented standards, callers and docs the change missed, and code that could be removed or reused. Verify each finding against the code.

Report at most eight findings, most severe first, each with file and line, a one-sentence statement of the defect, and the failure scenario or cost. Say what you could not confirm by reading, and which cases have no end-to-end test. Fewer findings, or none, is a good answer.

Plain words, no preamble. Do not start subagents.
