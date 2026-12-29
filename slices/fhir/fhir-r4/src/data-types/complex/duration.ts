import { Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { Code } from '../base/code.ts'
import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirString from '../base/fhir-string.ts'
import * as Timing from './timing.ts'

// FHIR R4 `Duration` is a specialization of `Quantity` (`Duration extends
// Quantity` in the R4 type set), so the wire shape is identical to Quantity.
//
// Duration is reachable both as a directly-named field (MedicationRequest's
// dispense-request durations) and through a `value[x]` / `bounds[x]` choice
// slot — web-trace's response-timing extension carries a `valueDuration` — so
// it registers itself like every other complex datatype here. That is what
// makes `Extension.valueDuration` and `Timing.repeat.boundsDuration`
// round-trip rather than fail encode with `UnregisteredDatatype`.
const DurationStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    code: OrNullAsOptional(Code),
    comparator: OrNullAsOptional(
      Schema.Union(
        Schema.Literal('<'),
        Schema.Literal('<='),
        Schema.Literal('>='),
        Schema.Literal('>')
      )
    ),
    system: OrNullAsOptional(Schema.String),
    unit: FhirString.Optional,
    value: OrNullAsOptional(Schema.Finite),
  })
)

const DurationSchema: Schema.Schema<typeof DurationStruct.Type, FhirR4.Duration, never> =
  DurationStruct

registerDatatypeSchema('Duration', DurationSchema)

/** A decoded `Duration`. */
type Type = typeof DurationSchema.Type

/** The UCUM code system, the one a `Duration`'s code may be of. */
const UCUM_SYSTEM = 'http://unitsofmeasure.org'

const isUnitOfTime = Schema.is(Timing.UnitOfTimeSchema)

/**
 * Whether `duration` keeps R4's `drt-1`: a code needs the UCUM system and a
 * value (`code.exists() implies ((system = %ucum) and value.exists())`),
 * and, as the rule's text says, a value needs a code, which is a unit of
 * time (`UnitsOfTime`: `d`, `wk`, …). `true` for a duration with neither
 * value nor code.
 */
const isInUnitOfTime = ({
  value,
  code,
  system,
}: {
  readonly value: number | null
  readonly code: string | null
  readonly system: string | null
}): boolean =>
  code === null ? value === null : value !== null && system === UCUM_SYSTEM && isUnitOfTime(code)

export { DurationSchema as Schema, isInUnitOfTime }
export type { Type }
