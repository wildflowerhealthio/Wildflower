import type { FastCheck } from 'effect'
import { Arbitrary, DateTime, Duration, Option, ParseResult, Schema, pipe } from 'effect'

import * as FhirDateTime from './fhir-date-time.ts'
import * as FhirDate from './fhir-date.ts'

// ---------------------------------------------------------------------------
// Strict primitive schemas
// ---------------------------------------------------------------------------

// `Schema.pattern`'s built-in `Arbitrary.make(...)` walks the regex via
// `fc.stringMatching`, which is correct but slow enough to dominate runtime
// when these primitives feed the value[x] choice for property tests over
// resources (each property run touches dozens of choice fields). The
// per-schema `arbitrary` annotations below keep generation fast while still
// emitting representational valid values across the spec ranges.

/** FHIR R4 `time`: `hh:mm:ss[.fff]` with leap-second tolerance. */
const TimeSchema = Schema.String.pipe(
  Schema.pattern(/^([01][0-9]|2[0-3]):[0-5][0-9]:([0-5][0-9]|60)(\.[0-9]{1,9})?$/),
  Schema.annotations({
    arbitrary: (): Arbitrary.LazyArbitrary<string> => (fc: typeof FastCheck) =>
      fc.constantFrom(
        '00:00:00',
        '23:59:59',
        '23:59:60',
        '12:30:45',
        '12:30:45.1',
        '12:30:45.123',
        '12:30:45.123456789',
        '06:15:30',
        '18:45:00.5'
      ),
  })
)

/** FHIR R4 `uri`/`url`/`canonical`: any non-whitespace string per spec regex. */
const UriSchema = Schema.String.pipe(
  Schema.pattern(/^\S*$/),
  Schema.annotations({
    arbitrary: (): Arbitrary.LazyArbitrary<string> => (fc: typeof FastCheck) =>
      fc.constantFrom(
        '',
        'http://example.com',
        'https://example.com/path?q=1#frag',
        'urn:oid:1.2.3.4',
        'Patient/123',
        '#contained',
        'data:,Hello'
      ),
  })
)

/**
 * FHIR R4 `date`: `YYYY`, `YYYY-MM`, or `YYYY-MM-DD`, with no time or zone.
 * Decoded as the wire string itself (a branded {@link FhirDate.Type}), so a
 * date keeps its precision and re-encodes byte for byte. A day its month does
 * not have (`2026-02-30`) fails to decode.
 */
const DateSchema = Schema.String.pipe(
  Schema.pattern(FhirDate.PATTERN),
  Schema.filter(FhirDate.is, { description: 'a date the calendar has' }),
  Schema.annotations({
    arbitrary: (): Arbitrary.LazyArbitrary<FhirDate.Type> => (fc: typeof FastCheck) =>
      fc
        .tuple(
          fc.integer({ min: 1, max: 9999 }),
          fc.integer({ min: 1, max: 12 }),
          fc.integer({ min: 1, max: 28 }),
          // How many of year / month / day the literal carries.
          fc.integer({ min: 1, max: 3 })
        )
        .map(([year, month, day, precision]) =>
          [
            String(year).padStart(4, '0'),
            String(month).padStart(2, '0'),
            String(day).padStart(2, '0'),
          ]
            .slice(0, precision)
            .join('-')
        )
        // Every literal is a date, no day being past the 28th: this only brands it.
        .filter(FhirDate.is),
  })
)

/**
 * A decoded `dateTime` that states a time: the instant it names, in UTC or at
 * a fixed offset. What a reader narrows a {@link FhirDateTime.Type} to when it
 * takes no date alone.
 */
const DateTimeInstantFromSelfSchema = Schema.Union(
  Schema.DateTimeUtcFromSelf,
  Schema.DateTimeZonedFromSelf
)

// FHIR bounds a `dateTime`'s year to [0001, 9999]. Epoch-ms from 1000-01-02
// through 9999-12-30 keep the year inside it at any offset.
const MIN_DATE_TIME_EPOCH_MILLIS = -30610137600000
const MAX_DATE_TIME_EPOCH_MILLIS = 253402214399999

const QUARTER_HOUR_MILLIS = Duration.toMillis('15 minutes')

/** Generator of the instants a `dateTime` can state: in UTC, and at every quarter-hour offset a zone has. */
const dateTimeInstantArbitrary = (fc: typeof FastCheck): FastCheck.Arbitrary<DateTime.DateTime> => {
  const epochMillis = fc.integer({
    min: MIN_DATE_TIME_EPOCH_MILLIS,
    max: MAX_DATE_TIME_EPOCH_MILLIS,
  })
  return fc.oneof(
    epochMillis.map((millis) => DateTime.unsafeMake(millis)),
    fc
      .tuple(epochMillis, fc.integer({ min: -12 * 4, max: 14 * 4 }))
      .map(([millis, quarterHours]) =>
        DateTime.unsafeMakeZoned(millis, { timeZone: quarterHours * QUARTER_HOUR_MILLIS })
      )
  )
}

/**
 * FHIR R4 `dateTime`, decoded to what the wire said ({@link FhirDateTime.Type}):
 * a date alone stays the {@link FhirDate.Type} it is, and a date with a time
 * is the instant it names, keeping its offset.
 *
 * @remarks
 * A value re-encodes at the precision it was written: a date alone byte for
 * byte, an instant with milliseconds and its offset. A time with no offset or
 * no seconds, which R4 forbids, fails to decode. The zone stays out of
 * decoding: `FhirDateTime.startIn` and `FhirDateTime.endIn` read a decoded
 * value as instants, given one.
 */
const DateTimeSchema = Schema.transformOrFail(
  Schema.String,
  Schema.Union(Schema.typeSchema(DateSchema), DateTimeInstantFromSelfSchema),
  {
    strict: true,
    decode: (wire, _options, ast) =>
      Option.match(FhirDateTime.tryFromWire(wire), {
        onNone: () =>
          ParseResult.fail(
            new ParseResult.Type(
              ast,
              wire,
              `a dateTime is a year, year-month or date, or a date and time with seconds and an offset; got "${wire}"`
            )
          ),
        onSome: ParseResult.succeed,
      }),
    encode: (dateTime) => ParseResult.succeed(FhirDateTime.wireOf(dateTime)),
  }
).annotations({
  arbitrary: (): Arbitrary.LazyArbitrary<FhirDateTime.Type> => (fc: typeof FastCheck) =>
    fc.oneof(Arbitrary.make(DateSchema), dateTimeInstantArbitrary(fc)),
})

/** FHIR R4 `id`: 1-64 chars of `[A-Za-z0-9\-.]`. */
const IdSchema = Schema.String.pipe(
  Schema.pattern(/^[A-Za-z0-9\-.]{1,64}$/),
  Schema.annotations({
    arbitrary: (): Arbitrary.LazyArbitrary<string> => (fc: typeof FastCheck) =>
      fc.constantFrom('a', '1', 'patient-001', 'v1.2.3', 'ABC-123.xyz', 'abc.def-123'),
  })
)

/**
 * Generator of `DateTime.Utc` values inside the FHIR `instant` year window: the
 * arbitrary of {@link InstantSchema}.
 */
const instantArbitrary: Arbitrary.LazyArbitrary<DateTime.Utc> = (
  fc: typeof FastCheck
): FastCheck.Arbitrary<DateTime.Utc> =>
  // FHIR `instant` regex bounds years to [1000, 9999]. Sample epoch-ms
  // within that window so `DateTime.formatIso` always emits a
  // FHIR-valid string. 0001-01-01T00:00:00Z → -62135596800000;
  // 9999-12-31T23:59:59.999Z → 253402300799999; clamp to
  // [1000-01-01, 9999-12-31].
  fc.integer({ min: -30610224000000, max: 253402300799999 }).map((ms) => DateTime.unsafeMake(ms))

/** FHIR R4 `instant`: precise UTC datetime, always with timezone, at least
 * seconds precision. Decoded shape is `DateTime.Utc`: an `instant` is a point
 * on the timeline whatever offset it was written at, unlike a `dateTime`
 * ({@link DateTimeSchema}).
 *
 * Note: the schema itself is `Schema.DateTimeUtc`, which accepts any ISO 8601
 * UTC datetime. A future tightening would add a refinement on the encoded
 * side enforcing the FHIR `instant` regex (year 1000–9999, mandatory tz
 * offset, at-least-second precision). The arbitrary annotation below already
 * stays inside the FHIR-valid range so property tests over schemas that
 * embed `InstantSchema` exercise spec-conformant values. */
const InstantSchema = pipe(
  Schema.DateTimeUtc,
  Schema.annotations({ arbitrary: (): Arbitrary.LazyArbitrary<DateTime.Utc> => instantArbitrary })
)

export {
  DateSchema,
  DateTimeInstantFromSelfSchema,
  DateTimeSchema,
  IdSchema,
  InstantSchema,
  TimeSchema,
  UriSchema,
  instantArbitrary,
}
