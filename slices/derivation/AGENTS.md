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
  its reason), and a `GenerateOffer`: `Offered` with `generate`,
  `SourcesNotWhole`, or `ReadingAgain`. `Unreadable` and `Read` both carry
  `readAgain` and the `GenerateProgress` of the last Generate for that rule,
  version and patient. `DerivationNotice`, which an app mounts with a rule
  and a patient, renders nothing while reading and while what is stored is
  current; otherwise the rule's title, what the last Generate did, the new
  and updated counts, the withdrawn values and what saving does to them,
  what could not be read, and one button: Generate (or Try again) when it is
  offered, Read again when the record is unreadable or its sources did not
  arrive whole, none while it is read again. It names a rule's
  sources by the rule's `sourceNoun` ("sleep spans from the watch").
  The app's sign-in grants reading what the rule reads, and writing
  `Observation`, `Provenance` and `Device`.

## Rules

- **Out of date means the answer would differ.** The plan makes the derived
  Observations again from the sources as they are now, and compares them with
  the stored ones by `DerivedObservation.isSameAs`. Nothing else decides it:
  no version number is compared, and no timestamp.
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
  whatever the server answered. The read keeps them; the notice does not count
  them as what could not be read, since they are not this person's.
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

| Code                  | What                                                       |
| --------------------- | ---------------------------------------------------------- |
| Night's sleep         | The sleeping time of the night that ended on the day       |
| Night's restful sleep | The restful time within that night, as the Pebble calls it |
| Daytime sleep         | The sleeping time of the day's naps                        |
| Naps                  | How many naps ended on the day                             |

- **A sleep** is the sleeping spans with less than an hour between them, taken
  as one.
- **The night** that ended on a day is the longest sleep ending on it, if it
  is three hours or more. A day can have no night: the watch was off.
- **A nap** is any other sleep, and belongs to the day it ends on.
- Each of the four is made only when there is something to say: no night, no
  night's sleep; no naps, no daytime sleep and no count.

Which of these is worth keeping is not known yet; they are cheap to make and
each stands alone.
