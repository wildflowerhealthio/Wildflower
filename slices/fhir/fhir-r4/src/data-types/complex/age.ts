import type { Schema } from 'effect'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Quantity from './quantity.ts'

/**
 * Wire schema for a FHIR R4 `Age`, a specialization of `Quantity` with the
 * same wire shape (`Age extends Quantity` in the R4 type set), so it is
 * {@link Quantity.Schema} under Age's name.
 *
 * @remarks
 * The `age-1` invariant (a UCUM unit of time and a positive value) is not
 * enforced; see "`Age` and `Duration` invariants not enforced" in the Client
 * Capabilities Reference.
 */
const AgeSchema: Schema.Schema<Quantity.Type, FhirR4.Age, never> = Quantity.Schema

registerDatatypeSchema('Age', AgeSchema)

export { AgeSchema as Schema }
