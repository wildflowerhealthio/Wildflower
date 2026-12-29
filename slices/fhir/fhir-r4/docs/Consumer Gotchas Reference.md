# fhir-r4 Consumer Gotchas Reference

Gotchas that bite **other packages** consuming `fhir-r4` — either building new schemas from its datatype schemas, or reading resources it has already decoded. For where the client itself deviates from the FHIR R4 spec, see the [Client Capabilities Reference](./Client%20Capabilities%20Reference.md).

## Building schemas from fhir-r4 datatypes: keep the top-level interface re-exports (TS2883)

When a package builds `Schema.Struct`s that spread or reference `fhir-r4`'s datatype schemas (`...DomainResource.fields`, `Extension.Schema`, `Bundle.searchsetBundle(...)`), the struct's inferred decoded type embeds `fhir-r4`'s named interfaces — `ExtensionType`, `ReferenceType`, `IdentifierType`, and `BundleValue` for the bundle factory. `tsgo`'s declaration emit can name those only if `fhir-r4` re-exports them **at the top level**. A namespace-only re-export (`export * as Extension` → `Extension.Type`) is not nameable from the consumer's `.d.ts`, so `vp pack` fails with **TS2883** ("cannot be named without a reference to 'ExtensionType'").

`vp check` (typecheck only) stays green — the leak bites only at `.d.ts` generation. Run `vp pack` on the **consuming** package to catch it.

The fix lives on the producer. `data-types/index.ts` carries a direct top-level re-export of each leaked interface:

```typescript
export type { Type as ExtensionType } from './special-purpose/extension.ts'
export type { ReferenceType, IdentifierType } from './complex/identifier-and-reference.ts'
export type { BundleValue } from './resources/bundle.ts'
```

`resources/index.ts` does the same for the resource-level interfaces a consumer's inferred type can embed — today `PlanDefinitionActionType` and `ConsentProvisionType`, the explicitly written decoded types of the recursive `PlanDefinition.action` and `Consent.provision`.

Keep these if you touch `fhir-r4` — removing one breaks every consumer's `vp pack`. When a consumer's inferred type names a new internal interface, re-export it flat from the producer rather than hand-rolling wire interfaces in the consumer (which is far more code, and forces exporting every `Encoded` interface too, or a wrapper referencing them fails with TS4023). Known consumers: `fhir-stu3-as-r4`, `rexall-be-well-source`, `strength-core-js`, and `medication-core` (whose `…/fhir` subpath is a separate `vp pack` entry, so pack the package, not just the root); the consumer-side view of this trap is pinned in [fhir-stu3-as-r4's AGENTS.md](../../fhir-stu3-as-r4/AGENTS.md).

## Re-decoding an already-decoded resource: `uri`/`url` fields are `URL`, not `string`

A FHIR `uri` primitive stays a plain string on the wire and on loosely-typed `contained` resources, but on a **fully-typed, already-decoded** `fhir-r4` resource it is a `URL` instance. `Coding.system` and `Identifier.system` are tightened to `Schema.URL` (`Attachment.url` stays a string, since R4 lets it be relative, `Binary/<id>`), so `sys instanceof URL === true` and `JSON.stringify` renders it unquoted. Re-decoding such a resource through a permissive local `Schema.Struct` with `system: Schema.String` then returns `Option.none()` for the whole concept whenever a top-level coding carries a system — silently disabling any `=== <system-uri>` comparison downstream.

The asymmetry is the tell: the same field reads as a `string` on a `contained` resource and as a `URL` on the top-level concept. `vp check` won't catch it; only a runtime decode of a resource carrying the field does.

When re-decoding an already-decoded resource (not raw wire) through a permissive local schema, either read `uri`/`url` fields as `Schema.Unknown`, or coerce both shapes to the string form:

```typescript
const nullableUri = Schema.transform(
  Schema.Union(Schema.String, Schema.instanceOf(URL)),
  Schema.String,
  {
    decode: (v) => (typeof v === 'string' ? v : v.href),
    encode: (v) => v,
  }
)
```

Better still, skip the local schema: when the slot is merely typed `any` on an already-decoded resource (a `medication[x]` choice slot), decode it with `Schema.typeSchema(<fhir-r4 schema>)`, which expects exactly the decoded shape (`URL`, `FhirDateTime.Type`); and decode a raw-wire `contained` entry with the full fhir-r4 resource schema. `medication-core`'s `src/fhir/medication-slots.ts` accessors do this — an earlier version hand-coerced `Coding.system` after a string-typed local `system` silently disabled its DIN and display-name fallbacks. The same asymmetry hits `dateTime` fields, which decode to a `FhirDateTime.Type` on the typed top level.

## A `dateTime` is a date alone or an instant, and a date alone needs a zone

Every FHIR `dateTime` a typed `fhir-r4` schema decodes — `Period.start`/`end` (so `Procedure.performedPeriod` and `CarePlan.period`), the `…DateTime` choice slots (`Procedure.performedDateTime`, `Observation.effectiveDateTime`, `Immunization.occurrenceDateTime`) and fields such as `MedicationRequest.authoredOn` — decodes with `DateTimeSchema` to a `FhirDateTime.Type`, which is what the wire said:

- A date alone (`2026`, `2026-03`, `2026-09-30`) stays the branded `FhirDate.Type` string it is, at the precision it was written.
- A date with a time is the instant it names with the offset it was written at: a `DateTime.Utc` for `Z`, a fixed-offset `DateTime.Zoned` for `±hh:mm`.

Both re-encode at the precision they were written: a date alone byte for byte, an instant with milliseconds and its offset (`2026-09-30T18:00:00-04:00` → `2026-09-30T18:00:00.000-04:00`). A time with no offset or no seconds, which R4 forbids, still decodes, to a `DateTime.Utc`: one with no offset is read in UTC. A day its month does not have (`2026-02-30`) fails to decode. `procedure.test.ts` pins the `performedPeriod` case, and `immunization.test.ts` a date-only `occurrenceDateTime`.

A date alone states no zone, so no decode can say which instants it covers. A reader that needs instants asks a getter and says whose calendar the date is read on, the viewer's for anything shown to someone:

- `FhirDateTime.startIn(timeZone, dateTime)` and `FhirDateTime.endIn(timeZone, dateTime)`: the first and last instant a value covers. An instant is its own; a date alone covers its day, month or year in `timeZone`. `FhirDate.startIn` / `endIn` are the same rule for a `date`, such as `birthDate`.
- `Period.startIn(timeZone, period)` and `Period.endIn(timeZone, period)`: the instants a period runs between, `None` for a bound it leaves open. A `Period.end` is inclusive to its precision, so an end of `2026-03` runs to the last millisecond of March.
- `FhirDateTime.mayBeOnOrBefore(first, second)`: order between two values when precision or zone leaves it undetermined. It is `false` only when `first` starts after `second` ends in every zone. `Period.isInOrder` and `MedicationDispense.isPreparedBeforeHandedOver` read it.

`DateTime.isDateTime(value)` tells an instant from a date alone, and an instant's own clock reading is its `DateTime.Zoned` parts. A reader that takes no date alone (a workout's period) narrows with `DateTimeInstantFromSelfSchema`. `instant`-typed elements (`Meta.lastUpdated`, `Observation.issued`, `Provenance.recorded`) are points on the timeline whatever offset they were written at, and decode to `DateTime.Utc` with `InstantSchema`.

The rules live in `data-types/base/fhir-date.ts` and `fhir-date-time.ts`, which load no schema: `human-name-display.ts` reads a name's period through them, and the consent page that loads it has a script budget.

A complex-typed choice slot (`performedPeriod`, `performedRange`, `effectivePeriod`) is typed `any` on the decoded resource even though its runtime value is the decoded datatype, so `start` there is a `FhirDateTime.Type` the compiler does not know about. Read it through `Schema.decodeUnknownOption(Schema.typeSchema(Period.Schema))` to get the typed shape back, as `procedure.test.ts` does.

## `valueCode` never encodes

fhir-r4 leaves the `code` datatype unregistered, so a non-null `valueCode` (on an `Extension` or any `value[x]`) typechecks and then fails `Schema.encode` with `fhir-r4 datatype "code" is intentionally unregistered`. Write a `valueString`, or a `valueCodeableConcept` when the system matters.

## See Also

- [Client Capabilities Reference](./Client%20Capabilities%20Reference.md) — where the client narrows or postpones the FHIR R4 spec
- [slices/fhir/AGENTS.md](../../AGENTS.md) — the fhir slice overview and guardrails
