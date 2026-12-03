# Learnings Inbox

A running log of non-obvious insights discovered during agent sessions. Triage periodically into the AGENTS.md or doc for the entry's area.

_Last triaged 2026-12-08 — traps moved to the nearest AGENTS.md, durable knowledge into the docs for its area (Effect, Testing, Persistence, CONTRIBUTING, fhir-r4), and entries already written up or about removed code dropped. Git history preserves everything removed._

<!-- Append new entries below this line -->

## `Match.when` over a value that holds FHIR resources hits TypeScript's depth limit

**Discovered during**: import-plan-state-1558 (routing the Planning machine's apply over `{ state, event }`)
**Learning**: `Match.when(pattern, f)` constrains `pattern` by `Match.Types.PatternBase<R>`, which maps every property of the matched type recursively and stops only at arrays. It is built before the pattern's own keys are looked at. Over a value holding a `BatchAsRead` (its copies' FHIR resources, a `DateTime`, an import plan's `HashMap`s), even a plain predicate case fails with "Type instantiation is excessively deep" and "circularly references itself". `Match.tag` and a tagged enum's `$match` read only `_tag` (`Types.Tags<'_tag', R>`) and compile fine, so route on one value's tag at a time: the state's `$match`, then the event's. How deep is too deep depends on the value: the import's `State` (the same batch, reached less deeply) takes `Match.when({ phase: { _tag: … } })` fine, and the case gets the state narrowed to that phase. That holds while the matched type is concrete. In a helper generic over the matched type (`R extends State`), the object pattern cannot be checked against `PatternBase<R>` while `R` is a type parameter; a refinement can, since a predicate from the concrete type fits any `R`. The import's apply routes through such a helper (`whenPhaseTagIs(tag, f)` in `state/apply.ts`), so it matches with `Predicate.isTagged(value.phase, tag)` as a refinement. `Match.exhaustive` after nested patterns needs the matched type to be a union, since each case only excludes a member: a `{ settings, phase }` whose `phase` is the union never narrows to `never`, but the same state written as a union over its phases does.
**Suggested destination**: docs/Effect/Patterns Reference.md
