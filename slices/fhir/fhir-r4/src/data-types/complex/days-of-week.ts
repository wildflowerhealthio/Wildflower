import { Schema } from 'effect'

/**
 * FHIR R4 `DaysOfWeek` value set (`http://hl7.org/fhir/ValueSet/days-of-week`):
 * mon | tue | wed | thu | fri | sat | sun, bound (required) wherever R4 names
 * a day of the week.
 */
const DaysOfWeekSchema = Schema.Literal('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')

/** One `DaysOfWeek` code — see {@link DaysOfWeekSchema}. */
type Type = typeof DaysOfWeekSchema.Type

export { DaysOfWeekSchema as Schema }
export type { Type }
