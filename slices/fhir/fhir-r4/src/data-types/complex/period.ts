import { type DateTime, Option, Predicate, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import * as FhirDateTime from '../base/fhir-date-time.ts'
import { DateTimeSchema } from '../base/primitives.ts'

const PeriodStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    end: OrNullAsOptional(DateTimeSchema),
    start: OrNullAsOptional(DateTimeSchema),
  })
)

/**
 * FHIR R4 `Period`. `start` and `end` each decode to what the wire said
 * ({@link DateTimeSchema}); {@link startIn} and {@link endIn} give the
 * instants the period runs between, given a zone.
 */
const PeriodSchema: Schema.Schema<typeof PeriodStruct.Type, FhirR4.Period, never> = PeriodStruct

registerDatatypeSchema('Period', PeriodSchema)

/** A decoded `Period`. */
type Type = typeof PeriodSchema.Type

const isPeriodSchema = Schema.is(Schema.typeSchema(PeriodSchema))

/**
 * Whether a decoded value is a `Period`, as its schema decides. The key
 * tests only spare the schema check on the values that cannot be one.
 */
const is = (value: unknown): value is Type =>
  Predicate.hasProperty(value, 'start') &&
  Predicate.hasProperty(value, 'end') &&
  isPeriodSchema(value)

/** A period that states both a start and an end. */
type Bounded = Type & { readonly start: FhirDateTime.Type; readonly end: FhirDateTime.Type }

/** Whether `period` states both a start and an end, the periods `per-1` compares. */
const isBounded = (period: Type): period is Bounded => period.start !== null && period.end !== null

/**
 * Whether `period` starts on or before it ends, as R4's `per-1` asks;
 * `true` when it is not {@link isBounded}, or when the order of its two ends
 * depends on the zone a date alone was written in
 * ({@link FhirDateTime.mayBeOnOrBefore}).
 */
const isInOrder = (period: Type): boolean =>
  !isBounded(period) || FhirDateTime.mayBeOnOrBefore(period.start, period.end)

/**
 * The first instant `period` covers, or `None` when it states no start: a
 * start written as a date alone begins with its day, month or year in
 * `timeZone` ({@link FhirDateTime.startIn}).
 */
const startIn = (timeZone: DateTime.TimeZone, period: Type): Option.Option<DateTime.Utc> =>
  Option.map(Option.fromNullable(period.start), (start) => FhirDateTime.startIn(timeZone, start))

/**
 * The last instant `period` covers, or `None` when it states no end. A
 * `Period.end` is inclusive to its precision, so an end written as a date
 * alone runs to the last millisecond of its day, month or year in `timeZone`
 * ({@link FhirDateTime.endIn}).
 */
const endIn = (timeZone: DateTime.TimeZone, period: Type): Option.Option<DateTime.Utc> =>
  Option.map(Option.fromNullable(period.end), (end) => FhirDateTime.endIn(timeZone, end))

export { PeriodSchema as Schema, endIn, is, isBounded, isInOrder, startIn }
export type { Bounded, Type }
