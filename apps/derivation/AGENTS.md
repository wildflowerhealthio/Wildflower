# AGENTS.md — apps/derivation

**Derivation**: the app for checking, debugging and generating the values
worked out of a person's own record, at
<https://derivation.wildflowerhealth.io/>. It signs in, picks a patient, and
shows each rule's values for that patient: what the rule makes now beside
what is saved on the server, what each value was worked out from, and why it
is in the state it is in.

## Packages

- **[`derivation-web`](./derivation-web/AGENTS.md)** — the app: the SMART shell
  (`SmartAppRoot`, its router, `config.ts`) at
  <https://derivation.wildflowerhealth.io/>, and the three pages below.

## Pages

Routes follow `smart-app-react`'s scheme: `/` redirects, `/patients` is the
picker, one patient's pages sit under `/patients/$patientId`, and All
patients opens `/rules`, which says a rule works on one person's record and
shows no plan.

- **Rules** (`/patients/$patientId`): each rule in `src/rules.tsx`'s `RULES`
  (today `SleepPerDay`), its title linking to its page, its version, the
  rule's newest day in words (`-latest-day.tsx`): the newest day on which
  the rule makes its leading value now (the night's sleep), else its newest
  day with any value it makes now, never one withdrawn; "Night's sleep:
  7 h 12 min" over its period, then whether it is saved ("Saved in the
  record.", "Found, not saved yet.", not found while a saved entry that may
  be it could not be read, or "Found; saved differently."), and a link to
  the day; with nothing made, "Nothing is worked out for any day yet.",
  never a zero. What to do, and whether Generate can, is left to the
  notice. Then the patient's counts of values: new, updated, withdrawn,
  current, and of the rule's sources "left out or unreadable" (the
  patient's own that did not decode, and entries that did not decode at
  all). The newest day and the counts are dimmed and busy while Generate
  saves or the record is read again. Under them,
  `derivation-react`'s `DerivationNotice` with `titleShownAbove`, so Generate,
  the reasons it is withheld and what it did (saved, stopped part-way,
  crashed) are the notice's own words.
- **A rule** (`/patients/$patientId/rules/$rule`, `$rule` the last segment of
  the rule's canonical URL): the same notice, which says when the record could
  not be read and offers Read again, then the plan one month at a time as a
  table: a row per day, newest first, its date a link to its page as the row's
  header, its state right after the date, then a column per value the rule
  makes (what is saved, and what is made now only where it differs: "6 h 15
  min → 8 h 8 min", or "8 h, saved differently" for an updated value that
  reads the same in a few characters; every value under a code that day, when
  there are several). Above it, a filter of days, counted as days: every day,
  or the days with a withdrawn, an updated or a new value, or with every value
  current; and links to the months either side. The filter and the month are
  in the address (`?month=2026-12&state=updated`), each read on its own, so a
  link to a month works, and only the month shown is rendered. On a narrow
  screen each day is a block of its own, its date and state on one line and
  each value there beneath under its name, so no column is hidden; an empty
  cell stays in its column for assistive technology. Then the values on no
  day, each in a day page's value block; then what was left out: the patient's
  sources and saved values that could not be read, each with which span it is
  (kind and start) and why in a line, in plain words where the cause is known
  ("it has no end time yet"), its whole reason folded beneath, how many
  entries did not decode at all, and how many were another patient's, none of
  which is shown. While Generate saves or the record is read again, all of
  this, filter counts, table, values on no day and left out, is one region,
  dimmed and busy, and the page says why once: the notice, or a line of the
  page's own when the notice says nothing.
- **A day** (`/patients/$patientId/rules/$rule/$day`, `$day` as
  `2026-12-26`): what failed and Read again when the record could not be
  read; the day's state, its values and its left-out sources in one region,
  dimmed and busy, with one line saying why, while Generate saves or the
  record is read again; for each value, its state; one line when what is
  saved and what is made now say the same thing ("7 h 12 min (7.2 h),
  final, Fri 25 Dec 23:10 to Sat 26 Dec 06:42"), else a row for every
  respect `DerivedObservation.differencesOf` names (value, unit, status,
  period, what it is of, what worked it out, the sources named, the
  derived tag, other details), each side in plain words, and the rest in a
  line; so an updated value always says why. The two sides never read the
  same: two Devices called the same say what each reads ("…, reading
  Device/…", "…, which names no Device to read"); a period that reads the
  same to the minute is shown to the second, a unit as each side writes it
  (unit, code, system), a code as its codings; only a respect with no finer
  words left has the saved side add "another detail of it differs". The
  sources row says how many sources each side names and each one on one
  side only ("named in the saved value, not counted now: …", "counted now,
  not named in the saved value: …"), a source with no reference that reads
  named by what it does say (its identifier, or its display), so two such
  stay two. How the saved value was saved (when,
  as new, updated or withdrawn, what the Provenance says put it together,
  and what the value itself names when that is another Device, and who
  asked) comes from two reads that each say on their own when they could
  not be read, with Read again beneath, and are dimmed while either is read
  again, saying so only when the page does not; what the value names as what worked
  it out is said in plain words for every case, a rule at its version, a
  Device that is no rule, "a Device the server holds no record of", a name
  that is no Device on this server, or none; its Provenance's recorded time beside the time the
  server last updated the value; and one table of its sources: those that
  count now beside those its Provenance names, with the version read now and
  the version when saved, saying which count now and not when saved, and,
  for each the saved value names that counts no longer, why, by what the
  rule's searches found: it counts no more (one the Provenance named), it
  does not count, it could not be read, it is retracted ("retracted
  (entered in error)") or no longer one the rule reads, or it is "not among
  what the rule's searches found" (the page looks nothing up by id, so it
  never says the server lacks it). A line beneath says the version when
  saved is the one the Provenance names, and, only when there is one, that
  a source only the saved value names has none. A source only the saved
  value names (its `derivedFrom`) is a row too, "named by the saved value
  only", so the compared row and the table list the same sources. A source
  is the same however its reference is written, relative or under the
  server's base, at any version. On a narrow screen each source is a block
  of its own (kind and times, the id beneath, then the versions, labelled),
  and the compared rows stack each respect over its two labelled sides, so
  nothing scrolls sideways. Then what was left out that bears on the day:
  the patient's sources and saved values that fall on it and could not be
  read, as the rule places them, then those left out that say no day and
  the entries that could not be read at all, which could be of any day, so
  every day page counts them; it says nothing was left out only when
  nothing is unplaced. A day with no value says "nothing this rule saved is
  on it": a value under the rule's codes that no rule made is on no day. A span is listed on every day it counts
  toward (a 19:30 bedtime is on the day's daytime and the next day's
  night), and a span with no end on the day of the window its
  start is in. A `$day` that is no date, like
  `2026-02-30`, shows no page.

What each page shows is `derivation-core`'s, through `derivation-react`'s
reads: the plan, the sources each value was made from, and the day a value
or a source falls on (the rule's `daysOf`). The pages group by that day and
format; they work nothing out. Days and times are
`Derivation.ASSUMED_ZONE`'s, and the rule pages say so, with the rule's
days in plain words from `src/rules.tsx` ("Night: 20:00 the evening before
to 12:00. Daytime: 12:00 to 20:00."), built from `SleepWindow`'s times. Hours are said as
people say them beside the decimal saved: "7 h 12 min (7.2 h)". A time no
heading on the page dates carries its year: when a value was saved and last
updated, a left-out span's start, two compared periods in different years,
and every time a value on no day shows ("Sun 20 Dec 2026 03:02").

A day's state is the worst of its values' states: withdrawn, then updated,
then new, then current (`-value-state.ts`'s `worstStateOf`).

Neither a page nor the notice says a new value is not saved while an entry on
the server that could be it could not be read: one that names the value's id,
or one that names no Observation id. Generate writes each value at its own id, so
an entry at another id is never it. `derivation-react`'s
`unreadStoredAtCountOf` is the one count of them, and `unreadEntriesOf` the
one wording, which the notice and the pages share. A day with no value asks
instead which entries could be of that day (`unreadStoredCountOf`): one that
did not decode at all, which could be of any day, or one of the patient's own
values left out on that day or on no day. The notice says it once, beside the
counts: "1 new value was not found on the server. 1 entry there could not be
read; if it is that value, saving replaces it. 3 new values are not yet saved
to the server." `-unread-saved.ts` words what a page says then: a
new value's line reads "Not found on the server; 1 entry there could not be
read and may be this value. Made now: …"; a day with nothing, "Nothing is
worked out for this day, and nothing this rule saved was found on the server
for it; …"; the rule page with nothing, "Nothing is worked out for any day,
and nothing this rule saved was found on the server; N entries there could
not be read."; a month cell, "may be saved → 8 h"; and a new tag reads "new,
may already be saved", rather than a fifth state.

## Rules

- **The patient is in the path**, by `smart-app-react`'s routing scheme, as
  Strength does: `/` opens the route the launch started on, else the
  launch's patient's rules, else the picker.
- **The scopes are what the rules read and write.** The app reads Patients,
  and reads, creates and updates Devices, Observations and Provenances. It
  never deletes.

## References

- [apps/strength/AGENTS.md](../strength/AGENTS.md) — the sibling whose
  routing the app mirrors.
- [slices/derivation/AGENTS.md](../../slices/derivation/AGENTS.md) — the
  rules, the plan and the reads the pages show.
- [slices/smart-app-react/AGENTS.md](../../slices/smart-app-react/AGENTS.md) —
  the shell and the patient choice.
- [apps/AGENTS.md](../AGENTS.md) — the rules every app follows.
