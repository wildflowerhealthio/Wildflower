import { type Arbitrary, DateTime, type FastCheck, Option, ParseResult, Schema } from 'effect'

import * as FhirDate from '../../data-types/base/fhir-date.ts'

/**
 * A FHIR R4 `date` search-parameter value (§ search.html#date). The value
 * targets resource elements of type `date`, `dateTime`, `instant`, `Period`,
 * or `Timing`.
 *
 * Per the spec, a `date` search is **intrinsically a match against a period**,
 * whatever the precision of the value and whatever the type of the element it
 * is compared to. This schema therefore decodes every value — prefixed or not,
 * complete or partial — to the same shape: a comparison {@link Prefix} and the
 * literal exactly as authored. {@link boundsIn} gives the closed interval that
 * literal denotes, given the zone a date alone is read in.
 *
 * - `ge2026` → `{ prefix: some('ge'), value: '2026' }`, in UTC bounded by
 *   `2026-01-01T00:00:00.000Z` and `2026-12-31T23:59:59.999Z`
 * - `2026-07` → `{ prefix: none(), value: '2026-07' }`, in UTC bounded by
 *   `2026-07-01T00:00:00.000Z` and `2026-07-31T23:59:59.999Z`
 *
 * @remarks
 * `value` is kept verbatim so no precision is invented on the wire — a
 * `date=2026-07` stays `2026-07` and lets the server apply its own range
 * interpretation.
 *
 * `prefix` is `None` when the wire carried none, which per § search.html#prefix
 * means `eq`; read it as `Option.getOrElse(prefix, () => 'eq' as const)`. The
 * absence is kept rather than materialized so encoding reproduces the query
 * byte for byte — `SearchParams` property-tests that no parameter is silently
 * normalized on its way to the server.
 */

/** FHIR search-parameter comparison prefixes valid on `date` parameters. */
const Prefix = Schema.Literal('eq', 'ne', 'gt', 'lt', 'ge', 'le', 'sa', 'eb', 'ap')
type Prefix = Schema.Schema.Type<typeof Prefix>

const PREFIXES = ['eq', 'ne', 'gt', 'lt', 'ge', 'le', 'sa', 'eb', 'ap'] as const
const isPrefix = (candidate: string): candidate is Prefix =>
  (PREFIXES as readonly string[]).includes(candidate)

/**
 * FHIR R4 `dateTime` grammar as § search.html#date relaxes it: a 4-digit year,
 * optionally narrowed to year-month, then full date, then a time with a
 * mandatory timezone. Seconds are **optional** — the search section departs
 * from the XML Schema dateTime type here ("Time can consist of hours and
 * minutes with no seconds") — while a timezone stays required once a time is
 * present, as in the underlying datatype.
 */
const FHIR_DATE_TIME =
  /^([0-9]([0-9]([0-9][1-9]|[1-9]0)|[1-9]00)|[1-9]000)(-(0[1-9]|1[0-2])(-(0[1-9]|[1-2][0-9]|3[0-1])(T([01][0-9]|2[0-3]):[0-5][0-9](:([0-5][0-9]|60)(\.[0-9]+)?)?(Z|(\+|-)((0[0-9]|1[0-3]):[0-5][0-9]|14:00)))?)?)?$/

/** Trailing `Z` or `±hh:mm` of a time-bearing literal. */
const TIMEZONE = /(?:Z|[+-][0-9]{2}:[0-9]{2})$/

/**
 * The bounds of a `hh:mm`, `hh:mm:ss`, or `hh:mm:ss.fff` clock reading, once
 * every level it leaves unspecified is filled in from the bottom and the top.
 */
const clockBounds = (clock: string): { readonly lower: string; readonly upper: string } => {
  if (clock.length === 5) return { lower: `${clock}:00.000`, upper: `${clock}:59.999` }
  // A leap second has no representation in POSIX time, so both bounds collapse
  // onto the last representable instant of the minute it belongs to.
  if (clock.slice(6, 8) === '60') {
    const lastInstant = `${clock.slice(0, 6)}59.999`
    return { lower: lastInstant, upper: lastInstant }
  }
  if (clock.length === 8) return { lower: `${clock}.000`, upper: `${clock}.999` }
  return { lower: clock, upper: clock }
}

const DATE_LENGTH = 'YYYY-MM-DD'.length

/** A period on the timeline: its earliest instant through its latest. */
interface Bounds {
  readonly lowerBound: DateTime.Utc
  readonly upperBound: DateTime.Utc
}

/**
 * The period a literal that states a time denotes, or `None` when its date and
 * time name no instant.
 */
const boundsOfTime = (literal: string): Option.Option<Bounds> => {
  const date = literal.slice(0, DATE_LENGTH)
  const time = literal.slice(DATE_LENGTH + 1)
  const zoneAt = time.search(TIMEZONE)
  if (zoneAt < 0) return Option.none()
  const { lower, upper } = clockBounds(time.slice(0, zoneAt))
  const zone = time.slice(zoneAt)
  return Option.zipWith(
    DateTime.make(`${date}T${lower}${zone}`),
    DateTime.make(`${date}T${upper}${zone}`),
    (lowerBound, upperBound) => ({ lowerBound, upperBound })
  )
}

/** Whether `literal`, which matches {@link FHIR_DATE_TIME}, names a real date and, with a time, real instants. */
const denotesAPeriod = (literal: string): boolean =>
  FhirDate.is(literal.slice(0, DATE_LENGTH)) &&
  (literal.length <= DATE_LENGTH || Option.isSome(boundsOfTime(literal)))

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/**
 * Generator of `date`/`dateTime` literals at every FHIR precision, inside the
 * `[1000, 9999]` year window so {@link DateTime.formatIso} always emits a
 * spec-valid, re-decodable string.
 */
const dateLiteral: Arbitrary.LazyArbitrary<string> = (fc: typeof FastCheck) => {
  const year = fc.integer({ min: 1000, max: 9999 }).map(String)
  const month = fc.integer({ min: 1, max: 12 }).map(twoDigits)
  const day = fc.integer({ min: 1, max: 28 }).map(twoDigits)
  const hourMinute = fc
    .tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 59 }))
    .map(([h, m]) => `${twoDigits(h)}:${twoDigits(m)}`)
  const date = fc.tuple(year, month, day).map(([y, m, d]) => `${y}-${m}-${d}`)
  return fc.oneof(
    year,
    fc.tuple(year, month).map(([y, m]) => `${y}-${m}`),
    date,
    fc.tuple(date, hourMinute).map(([d, hm]) => `${d}T${hm}Z`),
    fc
      .integer({ min: -30610224000000, max: 253402300799999 })
      .map((ms) => DateTime.formatIso(DateTime.unsafeMake(ms)))
  )
}

const decodedArbitrary: Arbitrary.LazyArbitrary<Decoded> = (fc: typeof FastCheck) =>
  fc.record({
    prefix: fc.oneof(
      fc.constant(Option.none<Prefix>()),
      fc.constantFrom(...PREFIXES).map(Option.some)
    ),
    value: dateLiteral(fc),
  })

const DateSearchValue = Schema.Struct({
  prefix: Schema.OptionFromSelf(Prefix),
  value: Schema.String.pipe(
    Schema.pattern(FHIR_DATE_TIME),
    Schema.filter(denotesAPeriod, { description: 'a date the calendar has' })
  ),
}).annotations({ arbitrary: () => decodedArbitrary })

type Decoded = Schema.Schema.Type<typeof DateSearchValue>

/**
 * The period `searchValue`'s literal denotes: its earliest instant through
 * its latest, a date alone read in `timeZone`.
 *
 * @remarks
 * The bounds follow the spec's rule for filling unspecified levels: the lower
 * bound takes the lowest possible value of every level the literal omits
 * (first month, first day, zero-filled time), the upper bound the highest
 * (last month, last day, `23:59:59.999`). A date alone states no zone, so its
 * day, month or year is the one `timeZone` has (`FhirDate.startIn`,
 * `FhirDate.endIn`); a literal with a time states its own.
 */
const boundsIn = (timeZone: DateTime.TimeZone, searchValue: Decoded): Bounds =>
  FhirDate.is(searchValue.value)
    ? {
        lowerBound: FhirDate.startIn(timeZone, searchValue.value),
        upperBound: FhirDate.endIn(timeZone, searchValue.value),
      }
    : // Total on a decoded value: `denotesAPeriod` has checked the literal.
      Option.getOrThrow(boundsOfTime(searchValue.value))

/**
 * A FHIR `date` search-parameter value: a wire string decoded to an optional
 * comparison prefix and the literal as authored. Encodes back to the exact
 * wire spelling.
 */
const DateSearchParam = Schema.transformOrFail(Schema.String, DateSearchValue, {
  strict: true,
  decode: (wire, _options, ast) => {
    const candidate = wire.slice(0, 2)
    const prefixed = isPrefix(candidate)
    // Absence is kept, not defaulted to the implied `eq`, so encode can
    // reproduce the query exactly as the caller spelled it.
    const prefix = prefixed ? Option.some(candidate) : Option.none<Prefix>()
    const value = prefixed ? wire.slice(2) : wire

    if (!FHIR_DATE_TIME.test(value)) {
      return ParseResult.fail(
        new ParseResult.Type(
          ast,
          wire,
          `a date search value must be a year, year-month, date, or date-and-time with a timezone; got "${value}"`
        )
      )
    }

    return denotesAPeriod(value)
      ? ParseResult.succeed({ prefix, value })
      : ParseResult.fail(
          new ParseResult.Type(ast, wire, `unrepresentable date search value "${value}"`)
        )
  },
  encode: (decoded) =>
    ParseResult.succeed(`${Option.getOrElse(decoded.prefix, () => '')}${decoded.value}`),
}).annotations({
  // Names the wire schema in the generated OpenAPI so the server-docs
  // console documents the `date` search parameter instead of showing an
  // opaque string. Pinned by `openapi-drift.test.ts`.
  identifier: 'FhirDateSearch',
  description:
    'A FHIR R4 date search value (§ search.html#date): an optional comparison ' +
    'prefix (eq/ne/gt/lt/ge/le/sa/eb/ap) in front of a date or dateTime of any ' +
    'precision, e.g. ge2026, 2026-07, or lt2026-07-27T14:27:30Z. The value ' +
    'denotes the period its precision implies. See ' +
    'slices/fhir/fhir-r4/docs/Client Capabilities Reference.md.',
})

/**
 * Several FHIR `date` search-parameter values comma-joined, matching a
 * resource any one of them matches (§ search.html#combining): `1980-02-03,1990-05-06`.
 * Each value decodes as {@link DateSearchParam} does, and the list encodes
 * back to the exact wire spelling.
 *
 * @remarks
 * A date value carries no reserved character (`,`, `|`, `$`, `\`), so the
 * values are joined as written.
 */
const AnyOf = Schema.compose(Schema.split(','), Schema.NonEmptyArray(DateSearchParam), {
  strict: false,
}).annotations({
  identifier: 'FhirDateSearchAnyOf',
  description:
    'Several FHIR R4 date search values (see FhirDateSearch) joined by commas, ' +
    'matching a resource any one of them matches, e.g. 1980-02-03,1990-05-06. See ' +
    'slices/fhir/fhir-r4/docs/Client Capabilities Reference.md.',
})

export { AnyOf, DateSearchParam as Schema, Prefix, boundsIn, type Bounds, type Decoded as Type }
