# Learnings Inbox

A running log of non-obvious insights discovered during agent sessions. Triage periodically into the AGENTS.md or doc for the entry's area.

_Last triaged 2026-12-08 — traps moved to the nearest AGENTS.md, durable knowledge into the docs for its area (Effect, Testing, Persistence, CONTRIBUTING, fhir-r4), and entries already written up or about removed code dropped. Git history preserves everything removed._

<!-- Append new entries below this line -->

## `Match.when` over a value that holds FHIR resources hits TypeScript's depth limit

**Discovered during**: import-plan-state-1558 (routing the Planning machine's apply over `{ state, event }`)
**Learning**: `Match.when(pattern, f)` constrains `pattern` by `Match.Types.PatternBase<R>`, which maps every property of the matched type recursively and stops only at arrays. It is built before the pattern's own keys are looked at. Over a value holding a `BatchAsRead` (its records' FHIR resources, a `DateTime`, an import plan's `HashMap`s), even a plain predicate case fails with "Type instantiation is excessively deep" and "circularly references itself". `Match.tag` and a tagged enum's `$match` read only `_tag` (`Types.Tags<'_tag', R>`) and compile fine, so route on one value's tag at a time: the state's `$match`, then the event's. How deep is too deep depends on the value: a state that holds the same batch less deeply, under a `phase` field, takes `Match.when({ phase: { _tag: … } })` fine, and the case gets the state narrowed to that phase. That holds while the matched type is concrete. In a helper generic over the matched type (`R extends State`), the object pattern cannot be checked against `PatternBase<R>` while `R` is a type parameter; a refinement can, since a predicate from the concrete type fits any `R`. Such a helper matches with `Predicate.isTagged(value.phase, tag)` as a refinement. `Match.exhaustive` after nested patterns needs the matched type to be a union, since each case only excludes a member: a `{ settings, phase }` whose `phase` is the union never narrows to `never`, but the same state written as a union over its phases does.
**Suggested destination**: docs/Effect/Patterns Reference.md

## A date string with a year under 1000 does not parse as that year

**Discovered during**: fhir-date-precision-1267 (the span a FHIR `date` covers)
**Learning**: `new Date('0001')` and `DateTime.make('0012')` do not give years 1 and 12: V8 reads a short all-digit string by its legacy rules. `Schema.DateTimeUtc` also reads `2026-02-30` as 2 March rather than refusing it. Build a date from calendar parts (`DateTime.make({ year, month, day })`, which sets the full year) and compare the day that comes back, as `fhir-r4`'s `fhir-date.ts` does.
**Suggested destination**: docs/Effect/Patterns Reference.md

## Importing `Schema` in a module the consent page loads breaks its script budget

**Discovered during**: fhir-date-precision-1267 (name display reading a period's end)
**Learning**: `@wildflowerhealthio/fhir-r4/patient-minimal` may load `effect`, and `patient-minimal.test.ts` only checks that, but the authorization server's consent page has a 153600 B gzipped script budget that `effect`'s `Schema` module alone exceeds (176 kB with it). The failure shows in `vp run pack`, not in a test. A rule that page needs lives in a module that imports no `Schema`, with the schema built on it elsewhere.
**Suggested destination**: slices/fhir/AGENTS.md
