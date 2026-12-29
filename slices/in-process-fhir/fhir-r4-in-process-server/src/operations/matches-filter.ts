import { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Option } from 'effect'

import type * as SearchParameter from '../entities/search-parameter.ts'
import { type Filter, FilterValue } from '../entities/search-query.ts'
import type * as StoredResource from '../entities/stored-resource.ts'
import {
  type Period,
  readCodings,
  readPeriods,
  readReferences,
  readStrings,
  ReferenceValue,
  SERVER_TIME_ZONE,
} from './parameter-values.ts'

/**
 * How each kind of search parameter compares a query's value with a
 * resource's (R4 § search.html#ptypes).
 *
 * @packageDocumentation
 */

/** `text` as a string search compares it: lower-cased, without diacritics (R4 § search.html#string). */
const foldedText = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()

/**
 * What may follow the last or second-last `/` of a canonical URL to name it:
 * the id, with the version or not (`squats`, `squats|2`), or the type and id
 * without one (`PlanDefinition/squats`), as HFS finds it.
 */
const ID_MAYBE_WITH_TYPE = /^(?:[A-Za-z]+\/[^/|]+|[^/]+)$/u

/**
 * Whether `reference`, as a query writes it, names `value`: a bare id names
 * a resource of that id of the parameter's target type (any type, when it
 * has none); `Type/id` names that resource, and an absolute URL ending in
 * one doesn't; a canonical is named by its URL, or as HFS has it by the id
 * the URL ends in, with the version the canonical pins or not at all, or by
 * the `Type/id` it ends in when the canonical pins no version.
 */
const referenceNames = (
  targetType: string | null,
  reference: string,
  value: ReferenceValue
): boolean =>
  ReferenceValue.$match(value, {
    Literal: ({ literalReference }) =>
      reference.includes('/')
        ? reference === `${literalReference.resourceType}/${literalReference.id}`
        : reference === literalReference.id &&
          (targetType === null || targetType === literalReference.resourceType),
    Canonical: ({ url }) =>
      url === reference || (ID_MAYBE_WITH_TYPE.test(reference) && url.endsWith(`/${reference}`)),
  })

/** A searched date and the period it denotes in {@link SERVER_TIME_ZONE}. */
type SearchedPeriod = DateSearchParam.Type & DateSearchParam.Bounds

/** A date prefix's comparison of the searched period with a resource's (R4 § search.html#prefix). */
type DateComparison = (searched: SearchedPeriod, period: Period) => boolean

/** `bound`'s test, or `true` for a bound a period leaves open. */
const openOr = (
  bound: Option.Option<DateTime.Utc>,
  test: (instant: DateTime.Utc) => boolean
): boolean => Option.match(bound, { onNone: () => true, onSome: test })

/** The resource's period lies inside the searched one. */
const liesWithin: DateComparison = ({ lowerBound, upperBound }, period) =>
  Option.exists(period.lowerBound, (start) => DateTime.greaterThanOrEqualTo(start, lowerBound)) &&
  Option.exists(period.upperBound, (end) => DateTime.lessThanOrEqualTo(end, upperBound))

/** Some of the resource's period lies after the searched one. */
const reachesAfter: DateComparison = ({ upperBound }, period) =>
  openOr(period.upperBound, (end) => DateTime.greaterThan(end, upperBound))

/** Some of the resource's period lies before the searched one. */
const reachesBefore: DateComparison = ({ lowerBound }, period) =>
  openOr(period.lowerBound, (start) => DateTime.lessThan(start, lowerBound))

/** A date written to the minute: `2024-01-02T10:30Z`. */
const TO_THE_MINUTE = /T\d{2}:\d{2}(?:Z|[+-])/u

/** How far `ap` reaches past each side of a searched date, by how precisely the date is written: HFS's margins. */
const approximateMarginOf = ({
  value,
}: SearchedPeriod): Partial<DateTime.DateTime.PartsForMath> => {
  if (value.length === 'YYYY'.length) return { years: 1 }
  if (value.length === 'YYYY-MM'.length) return { months: 1 }
  if (value.length === 'YYYY-MM-DD'.length) return { days: 1 }
  return TO_THE_MINUTE.test(value) ? { minutes: 10 } : { seconds: 10 }
}

/**
 * The resource's period overlaps the searched one widened by its margin. The
 * margin is added to the instant the searched period is over by, not to its
 * last: a month after February is all of March, not its first 28 days.
 */
const liesNear: DateComparison = (searched, period) => {
  const margin = approximateMarginOf(searched)
  const windowStart = DateTime.subtract(searched.lowerBound, margin)
  const windowEnd = DateTime.add(DateTime.add(searched.upperBound, { millis: 1 }), margin)
  return (
    openOr(period.lowerBound, (start) => DateTime.lessThan(start, windowEnd)) &&
    openOr(period.upperBound, (end) => DateTime.greaterThanOrEqualTo(end, windowStart))
  )
}

/** Each date prefix's comparison. */
const DATE_COMPARISONS: {
  readonly [Prefix in typeof DateSearchParam.Prefix.Type]: DateComparison
} = {
  eq: liesWithin,
  ne: (searched, period) => !liesWithin(searched, period),
  gt: reachesAfter,
  lt: reachesBefore,
  ge: (searched, period) => reachesAfter(searched, period) || liesWithin(searched, period),
  le: (searched, period) => reachesBefore(searched, period) || liesWithin(searched, period),
  sa: ({ upperBound }, period) =>
    Option.exists(period.lowerBound, (start) => DateTime.greaterThan(start, upperBound)),
  eb: ({ lowerBound }, period) =>
    Option.exists(period.upperBound, (end) => DateTime.lessThan(end, lowerBound)),
  ap: liesNear,
}

/** Whether `value` matches any value `parameter` reads on `resource`, by the parameter's kind. */
const matchesValue = (
  parameter: SearchParameter.Type,
  value: FilterValue,
  resource: StoredResource.Type
): boolean =>
  FilterValue.$match(value, {
    CodeInAnySystem: ({ code }) =>
      readCodings(parameter, resource).some((coding) => coding.code === code),
    CodeWithoutSystem: ({ code }) =>
      readCodings(parameter, resource).some(
        (coding) => Option.isNone(coding.system) && coding.code === code
      ),
    CodeInSystem: ({ system, code }) =>
      readCodings(parameter, resource).some(
        (coding) =>
          coding.code === code &&
          Option.contains(
            Option.orElse(coding.system, () => Option.fromNullable(parameter.impliedSystem)),
            system
          )
      ),
    // Only a coding that names its system: as HFS answers it, `system|`
    // never finds a `code` by the system its binding implies.
    AnyCodeInSystem: ({ system }) =>
      readCodings(parameter, resource).some((coding) => Option.contains(coding.system, system)),
    Reference: ({ reference }) =>
      readReferences(parameter, resource).some((referenceValue) =>
        referenceNames(parameter.targetType, reference, referenceValue)
      ),
    StringStart: ({ start }) =>
      readStrings(parameter, resource).some((text) =>
        foldedText(text).startsWith(foldedText(start))
      ),
    Date: ({ date }) => {
      const searched = { ...date, ...DateSearchParam.boundsIn(SERVER_TIME_ZONE, date) }
      return readPeriods(parameter, resource).some((period) =>
        DATE_COMPARISONS[Option.getOrElse(date.prefix, () => 'eq' as const)](searched, period)
      )
    },
  })

/**
 * Whether `resource` passes `filter`: any of the filter's values matches any
 * value its parameter reads, by the parameter's kind.
 */
const matchesFilter = (filter: Filter, resource: StoredResource.Type): boolean =>
  filter.anyOf.some((value) => matchesValue(filter.parameter, value, resource))

export { matchesFilter }
