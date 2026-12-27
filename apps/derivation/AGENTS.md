# AGENTS.md — apps/derivation

**Derivation**: a web app for checking, debugging and generating a person's
derived data, rule by rule. Its one package is `derivation-web`; the rules, the
plan and the notice other apps mount are
[`slices/derivation`](../../slices/derivation/AGENTS.md).

SKETCH: the pages below are the model to agree. Nothing is built.

## Pages

- **Rules** (`/`): each rule, with its version and the patient's counts: new,
  updated, orphaned, current, and sources left out. Generate for one rule, or
  for all.
- **A rule** (`/rules/:rule`): the plan day by day, newest first. A day is
  one row: what is stored, what the rule makes now, and which of the four
  states it is in. Filter by state.
- **A day** (`/rules/:rule/:key`): everything behind one value.

```text
Sleep each day · 2026-12-26                              updated
────────────────────────────────────────────────────────────────
              Stored              Rule makes now
Sleep         7 h 12 min          7 h 40 min
Restful       2 h 05 min          2 h 05 min
Rule          v1                  v1

Sources (3)                                          counted
  Sleeping   23:41 → 03:10   Observation/wf-…  v4    3 h 29 min
  Sleeping   03:25 → 07:36   Observation/wf-…  v2    4 h 11 min   new since stored
  Restful    00:30 → 02:35   Observation/wf-…  v4    2 h 05 min

Left out (1)
  Observation/wf-…   no end to its period

Provenance of the stored value
  Generated 2026-12-26 08:02 by Derivation, asked by Ruth
  From 2 sources: Observation/wf-…/_history/4, Observation/wf-…/_history/1

                                              [ Generate this day ]
```

## Rules

- **The page computes nothing of its own.** Every number on it is
  `derivation-core`'s: the same plan the notice counts.
- **A left-out source says why**, in the decode's own words.
- **It writes only what a rule makes.** There is no editing of a derived
  value here.
