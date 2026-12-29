import { type Arbitrary, DateTime, Option, ParseResult, Predicate, Schema } from 'effect'

import {
  OrNullAsOptional,
  StructNoContext,
  mutableEncoded,
} from '@wildflowerhealthio/kitchen-sink/schema'

import type * as FhirR4 from 'fhir/r4.d.ts'

import { registerDatatypeSchema } from '../base/datatype-registry.ts'
import * as Element from '../base/element.ts'
import { instantArbitrary } from '../base/primitives.ts'
import { endOfPartialDate, mayBeOnOrBefore } from './partial-date.ts'

/**
 * A `Period.end` `dateTime`, decoded to the last instant it covers: a partial
 * date to the last millisecond of its day, month or year in UTC
 * ({@link endOfPartialDate}), anything else exactly as `Schema.DateTimeUtc`
 * decodes it. Encodes with `DateTime.formatIso`.
 */
const PeriodEndSchema = Schema.transformOrFail(Schema.String, Schema.DateTimeUtcFromSelf, {
  strict: true,
  decode: (wire, options) =>
    Option.match(endOfPartialDate(wire), {
      onNone: () => ParseResult.decodeUnknown(Schema.DateTimeUtc)(wire, options),
      onSome: ParseResult.succeed,
    }),
  encode: (end) => ParseResult.succeed(DateTime.formatIso(end)),
}).annotations({ arbitrary: (): Arbitrary.LazyArbitrary<DateTime.Utc> => instantArbitrary })

const PeriodStruct = mutableEncoded(
  StructNoContext({
    ...Element.fields,
    end: OrNullAsOptional(PeriodEndSchema),
    start: OrNullAsOptional(Schema.DateTimeUtc),
  })
)

/**
 * FHIR R4 `Period`. `start` decodes to the first instant it covers and `end`
 * to the last, a partial date's in UTC: `{ start: '2026-03', end: '2026-03' }`
 * spans `2026-03-01T00:00:00.000Z` through `2026-03-31T23:59:59.999Z`.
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
type Bounded = Type & { readonly start: DateTime.Utc; readonly end: DateTime.Utc }

/** Whether `period` states both a start and an end, the periods `per-1` compares. */
const isBounded = (period: Type): period is Bounded => period.start !== null && period.end !== null

/**
 * Whether `period` starts on or before it ends, as R4's `per-1` asks;
 * `true` when it is not {@link isBounded}, or when one end is a date alone
 * and the other a time that may fall within it ({@link mayBeOnOrBefore}). A
 * partial `end` counts to the last instant it covers.
 */
const isInOrder = (period: Type): boolean =>
  !isBounded(period) || mayBeOnOrBefore(period.start, period.end)

export { PeriodSchema as Schema, is, isBounded, isInOrder }
export type { Bounded, Type }
