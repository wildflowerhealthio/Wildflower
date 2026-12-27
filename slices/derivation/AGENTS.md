# AGENTS.md — slices/derivation

Derived data: values worked out of a person's own record and stored beside it,
each saying what it was worked out from. The first is the sleep of each day,
from the sleep spans a Pebble records; the medications taken on a day and a
day's sleep quality are rules of the same shape. The app for checking a rule's
work, source by source, is [`apps/derivation`](../../apps/derivation/AGENTS.md).

- `derivation-core` — the pure layer. A `Derivation` is a rule; a
  `DerivedObservation` is what a rule makes; a `DerivationPlan` compares what
  the rule makes now with what is stored; a `Generation` is the plan as one
  transaction, each write with its `DerivationProvenance`. `SleepPerDay` is the
  first rule. No DOM, no React, no clock and no time zone of its own.
- `derivation-react` — `DerivationNotice`, which an app mounts with its SMART
  client and a patient. It shows nothing while the stored data is current, and
  a count with a Generate button when it is not.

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
  from the rule, the patient and what the value is of (the day), and its
  Provenance's id from that id, so each is a PUT that replaces.
- **A derived Observation is never a source.** Each carries the derived tag,
  and a rule's read leaves tagged Observations out, so no rule feeds on its
  own output or another's.
- **Generate overwrites.** A derived Observation changed by hand differs from
  what the rule makes, so the plan lists it as updated and Generate puts the
  rule's answer back.
- **The rule's version is in what it writes** (`Observation.method`'s coding),
  so a changed rule makes every stored value differ, and the plan offers them
  all again.

## What each derived Observation carries

| Where | What |
| --- | --- |
| `id` | From the rule's canonical URL, the patient and the day |
| `meta.tag` | Wildflower's `derived` tag |
| `method` | The rule: its canonical URL as the code's system, its version |
| `derivedFrom` | The sources FHIR lets it name (Observations, not `MedicationAdministration`s), unversioned so they still resolve |
| `device` | The sources' device, when they all name the same one |
| `Provenance.target` | The derived Observation |
| `Provenance.entity` | Every source, of any type, at the version read, role `derivation` |
| `Provenance.agent` | The app as `assembler`; the signed-in person, when the grant names one |
| `Provenance.policy` | The rule's canonical URL and version |
| `Provenance.activity` | `CREATE` or `UPDATE` |
| `Provenance.recorded` | When it was generated |
