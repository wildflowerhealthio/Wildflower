# AGENTS.md — slices/derivation

Derived data: values worked out of a person's own record and stored beside it,
each saying what it was worked out from. The first is the sleep of each day,
from the sleep spans a Pebble records; the medications taken on a day and a
day's sleep quality would be rules of the same shape.

- `derivation-core` — the pure layer. A `Derivation` is a rule; a
  `DerivedObservation` is what a rule makes; a `DerivationPlan` compares what
  the rule makes now with what is stored; a `Generation` is the plan as one
  transaction, each write with its `DerivationProvenance`. A `RuleDevice` is
  the rule at one version, as the `Device` that made them. `SleepPerDay` is the
  first rule. No DOM, no React and no clock of its own. The transaction holds
  a `Device`, which is not among `fhir-r4`'s resources, so a caller posts it
  to the FHIR base's `POST /` as it is, not through `persistTransactionBundle`.
- `derivation-react` — derived data in a SMART app. `useDerivationPlan` reads
  every page of a rule's source searches and of its stored search through the
  app's SMART client, and makes the plan: `Reading`, `Unreadable`, or `Read`
  with the plan, the sources and stored values as read (each left out with
  where the decode failed in one line, and its whole reason; the sources'
  also with `found`, every resource the source searches found before the rule
  picked what it reads, so a page can tell a retracted source from one the
  searches missed), and a
  `GenerateOffer`: `Offered` with `generate`, `SourcesNotWhole`, or
  `ReadingAgain`. `Unreadable` and `Read` both carry `readAgain` and the
  `GenerateProgress` of the last Generate for that rule, version and patient.
  `DerivationNotice`, which an app mounts with a rule and a patient, renders
  nothing while reading and while what is stored is current; otherwise the
  rule's title, what the last Generate did, the new and updated counts, the
  withdrawn values and what saving does to them, what could not be read, and
  one button: Generate (or Try again) when it is offered, Read again when the
  record is unreadable or its sources did not arrive whole, none while it is
  read again. It names a rule's sources by the rule's `sourceNoun` ("sleep
  spans from the watch"). A host that shows the rule's title right above the
  notice passes `titleShownAbove`, and the notice leaves its own out.
  `useValueProvenance` reads, for one saved value, the Provenance Generate
  wrote beside it, none when the server has none or its target is another
  value. `useSavedBy` reads what the value's `device` names, keyed by that
  `device`, so values whose `device` is the same share one read: a
  `Device/<id>`, versioned or not, relative or under the server's own FHIR
  base, is read at its id, and `SavedBy` is a rule's `RuleDevice`, a Device
  that is no rule's, or nothing on the server; a `device` that names no
  `Device/<id>` to read is `NoDeviceReference`, and none at all, or one that
  says nothing, `Unnamed`. A Provenance whose target names any version of the
  value, relative or under the server's own base, is the value's. Each
  reading's `Read` says `isBeingReadAgain` while what it shows is being read
  again. Each read stands on its own, and both sit under the reading's query
  key, so Generate's read again and the reading's `readAgain` read them again.
  Generate settles once the plan is read again; the reads under it are read
  again without the write waiting on them. `GENERATE_SAVING_LINE` is the
  notice's words while Generate saves, and `RECORD_READING_AGAIN_LINE` its
  words while the record is read again and the plan in hand may be out of
  date, for a page to say them too. `noticeSaysStaleLine` says whether the
  notice is saying either for a reading, so a page beside it that dims what it
  shows says the line only when the notice does not: the one place that
  decides it. `relativeReferenceOf`, given the server's FHIR base, is the one
  reading of a reference: its type, id and version (`Device/x`,
  `Device/x/_history/1` and the absolute form under the base are the same
  Device), none for another server's URL or anything else. A page that
  compares references reads them with it, as the package does.
  `unreadStoredCountOf` counts the entries among the values on the server
  that could not be read and could be of the days asked: every entry that
  did not decode, which could be of any day, and the patient's own values
  left out that fall on one of those days or say no day (every one, when
  no days are asked). `unreadStoredAtCountOf` counts those that could be
  one of the values at some ids: an entry that names one of those ids, and
  every undecoded entry that names no Observation id. Generate writes each value at its own id, so
  an entry at another id is never it; the stored read keeps the ids of the
  undecoded entries that still name themselves an Observation for this.
  `unreadEntriesOf` words them: the notice's count and words, for a page to
  share. The notice says a new value was not found, not that it is not yet
  saved, only while `unreadStoredAtCountOf` of its id is above zero. The
  app's sign-in grants reading what the rule reads and `Provenance` and
  `Device`, and writing `Observation`, `Provenance` and `Device`.
- Test helpers for an app's tests, kept out of the main entries: the core's
  `./test-helpers` (Pebble spans as a server holds them, and arbitraries of
  them) and `derivation-react`'s `./test-helpers` (an in-memory FHIR server
  answering searches, reads by id and transactions over the real SMART
  runtime).

## Rules

- **Out of date means the answer would differ.** The plan makes the derived
  Observations again from the sources as they are now, and compares them with
  the stored ones by `DerivedObservation.isSameAs`. Nothing else decides it:
  no version number is compared, and no timestamp. `differencesOf` names the
  respects they differ in (value, unit, status, period, code, device, sources,
  derived tag, or another detail), and is empty exactly when `isSameAs` holds:
  the two are one comparison, so a page can always say why a value is out of
  date.
- **What a rule makes is an Observation, whatever it read.** Its sources may
  be of any type, and the Provenance names them all.
- **A source's version is not part of the answer.** A watch's sync PUTs every
  span again, so a version moves without the span changing. Versions are
  written to the Provenance, as what was read, and never compared.
- **No data is not zero.** A rule makes nothing for a day with no source. It
  never writes a 0 that nobody measured.
- **Generating twice writes the same thing.** A derived Observation's id comes
  from the rule, the patient and what the value is of (the day and the code),
  and its Provenance's id from that id, so each is a PUT that replaces.
- **The software and its rule are a Device.** A `RuleDevice` is one rule at one
  version: a `Device` whose id comes from the rule's canonical URL and version,
  PUT in the same transaction. It is every derived Observation's `device` and
  its Provenance's `assembler`. The watch that measured the sources is found
  through the sources.
- **A day is Eastern time's.** `Derivation.ASSUMED_ZONE` (`America/New_York`)
  is the one place that says so, until a person's zone is a setting.
- **A rule says which days a resource falls on.** Its `daysOf`, given only
  the zone, says every day a resource counts toward: a value it made or
  stored, its own day; a resource it reads, decoded or not, the days of the
  values it would count in by its time; anything else, none. A page groups by
  day without working days out, and needs no other resource to do it.
- **A value nothing supports any more is `entered-in-error`, not deleted.**
  When a stored value's sources are gone the plan lists it as orphaned, and
  Generate writes it again with that status and a Provenance saying so
  (`NULLIFY`, from no source). A
  value already `entered-in-error` that the rule still does not make is
  current.
- **A derived Observation is never a source.** Each carries the derived tag,
  and a rule's read leaves tagged Observations out, so no rule feeds on its
  own output or another's.
- **A plan is made from every page.** The caller reads every page of both the
  sources and the stored values before making a plan: a partial read finds
  stored nights whose sources it missed, and withdraws them.
- **Generate writes in parts.** `DerivationPlan.chunksOf` splits a plan into
  parts of at most `VALUES_PER_TRANSACTION` (100) values, each its own
  transaction with the `RuleDevice` and every Observation beside its
  Provenance, posted one after another. The first that fails stops the rest,
  and the record is read again: what landed is current, and the notice counts
  what is left.
- **An unreadable record is no plan.** When a page of any search fails, the
  notice says the record could not be read, offers no Generate, and offers
  Read again.
- **No Generate over sources that did not arrive whole.** When an entry a
  source search found does not decode as a FHIR resource at all, it may be a
  source, and writing could shorten a value or withdraw it: the reading's
  `GenerateOffer` is `SourcesNotWhole`, the counts are still shown, and
  Generate is not offered. A stored entry that does not decode withholds
  nothing, since the rule writes its value again under the same id; nor does
  a source the rule's schema leaves out, or another patient's, which are
  counted. Such an entry is said once, on the line that withholds Generate,
  and not among the sources left out.
- **Generate reads again however it ends**: landed, stopped, or crashed. What
  it did is kept beside the reading, so it is still said when the read after
  it fails.
- **One Generate per reading.** Every Generate runs under a mutation key made
  from the reading's key, and its progress is the latest under that key in
  the `QueryClient`'s mutation cache: every mount for the same rule, version
  and patient says the same progress, and a second Generate does not start
  while one is saving.
- **No Generate over a plan being read again.** While the reading is fetched
  again and no Generate for it is saving, the offer is `ReadingAgain`: the
  plan in hand may be out of date, and writing it could call new what is
  stored. The notice shows the counts and no button until the read is in.
- **A write is claimed only when confirmed.** A part whose submit fails may
  still have landed (a dropped connection, an answer that does not decode),
  so a stop says the rest "could not be confirmed"; when the read after it
  finds the plan current, the notice says every value is now saved.
- **The clock is read once per Generate**, so every Provenance of one Generate
  says the same `recorded`. No person is named as responsible party: the
  sign-in does not keep the grant's `fhirUser`.
- **Nothing of another patient is ever a source or in a plan.** A source or a
  stored value whose `subject` is not the patient's is left out, saying so,
  whatever the server answered. `Derivation.isAboutPatient` is the one test of
  whose a resource is. The read keeps them; the notice does not count them as
  what could not be read, since they are not this person's.
- **A source the rule cannot read is counted; what it does not read is not.**
  A walk, a run or a withdrawn span is no source. A sleeping span with no end
  is left out, with the decode's reason, and counted.
- **Generate overwrites.** A derived Observation changed by hand differs from
  what the rule makes, so the plan lists it as updated and Generate puts the
  rule's answer back. One whose status, tag or `device` was changed is matched
  by its id all the same.
- **Only a tagged value is withdrawn.** An Observation under a rule's code
  without the derived tag may be one a person wrote, so when the rule makes
  nothing under its id the plan leaves it alone.
- **The rule's version is in what it writes** (its `device` is the rule at
  that version), so a changed rule makes every stored value differ, and the
  plan offers them all again.

## What each derived Observation carries

| Where                 | What                                                                                                             |
| --------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `id`                  | From the rule's canonical URL, the patient, the day and the code                                                 |
| `meta.tag`            | Wildflower's `derived` tag                                                                                       |
| `derivedFrom`         | The sources FHIR lets it name (Observations, not `MedicationAdministration`s), unversioned so they still resolve |
| `device`              | The `RuleDevice`: this software running the rule at its version                                                  |
| `Provenance.target`   | The derived Observation                                                                                          |
| `Provenance.entity`   | Every source, of any type, at the version read, role `derivation`                                                |
| `Provenance.agent`    | The `RuleDevice` as `assembler`; the signed-in person as responsible party, when the grant names one             |
| `Provenance.policy`   | The rule's canonical URL and version                                                                             |
| `Provenance.activity` | `CREATE`, `UPDATE` or `NULLIFY`                                                                                  |
| `status`              | `final`; `entered-in-error` once nothing supports it                                                             |
| `Provenance.recorded` | When it was generated                                                                                            |

## Sleep each day

`SleepPerDay` makes up to four Observations for a day, each under its own code
and each a decimal number of hours (`h`), or a count:

| Code                  | What                                                               |
| --------------------- | ------------------------------------------------------------------ |
| Night's sleep         | The sleeping time in the day's night window                        |
| Night's restful sleep | The restful time within that sleeping time, as the Pebble calls it |
| Daytime sleep         | The sleeping time in the day's daytime window                      |
| Naps                  | How many stretches of sleep in the daytime window touch no edge    |

- **A day has two windows**, on `Derivation.ASSUMED_ZONE`'s wall clock: its
  night, from 20:00 on the day before to 12:00 on it, and its daytime, from
  12:00 to 20:00. `SleepWindow.NIGHT_STARTS_AT` and `NIGHT_ENDS_AT` are the
  one place that says those times, and `SleepWindow.containing` the one place
  an instant is given its window. The windows of all days follow one another,
  so every instant is in exactly one.
- **A span that crosses 12:00 or 20:00 is split at it**, and each part counts
  in its own window: a sleep from 19:30 to 06:00 is half an hour of daytime
  sleep (and no nap) on one day and ten hours of night's sleep on the next,
  and the span is a source of both.
- **Sleeping time is the time the sleeping spans cover** within the window,
  overlaps counted once (a re-paired watch's copies count once), wakes left
  out. Durations are real elapsed time, so a night window is 15 hours long on
  the day the clocks spring forward and 17 on the day they fall back.
- **Restful time is the restful spans' time within the night's sleeping
  time**, so never more than the night's sleep, and is made whenever the
  night's sleep is, 0 included. Its sources are the night's sleeping spans and
  the restful spans that share time with them.
- **A stretch of sleep** is sleeping time with less than an hour between its
  parts (`GAP_BETWEEN_SLEEPS`).
- **A nap is a stretch in the daytime window that touches neither edge.** A
  stretch that begins at 12:00 ran on from the night, and one that ends at
  20:00 runs into the next night: their hours are daytime sleep, but neither
  is a nap. So 08:00 to 13:00 is an hour of daytime sleep and no nap, and
  14:00 to 14:35 is one nap. The count is made whenever daytime sleep is, 0
  included, from the same spans.
- **No value of nothing.** A window's values are made only when its sleeping
  time rounds to at least a hundredth of an hour: restful spans alone make
  nothing, a day the watch was off has no night, and a ten-second sleep is no
  night. With no night's sleep there is no restful sleep; with no daytime
  sleep, no naps.
- **A value's period** runs from the first sleeping instant in its window to
  the last, so it never leaves its window.
- **Which days a span is on** is the day of every window it shares time
  with and counts in: a sleeping span's every window, a restful span's night
  windows alone; a span with no end, the window its start is in. A span's
  days are told from it alone, so it is listed on a day where it is no
  value's source in two cases: a restful span in a night window whose
  sleeping time it shares none of, and any span in a window whose sleeping
  time rounds to nothing, so that the window makes no value.

Which of these is worth keeping is not known yet; they are cheap to make and
each stands alone.
