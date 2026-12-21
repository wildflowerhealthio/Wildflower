import type { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { LiteralReference } from '@wildflowerhealthio/fhir-r4/resources'
import { DateTime, Option, String as Str } from 'effect'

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
} from './parameter-values.ts'

/**
 * How each kind of search parameter compares a query's value with a
 * resource's, as HFS answers the same search.
 *
 * @packageDocumentation
 */

/** `text` as a string search compares it: lower-cased, without diacritics, as HFS indexes a name part. */
const foldedText = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()

/** A canonical URL without the `|version` it may pin. */
const canonicalWithoutVersion = (url: string): string => Str.split(url, '|')[0]

/**
 * Whether `reference`, as a query writes it, names `value`: a bare id names
 * a resource of that id of the parameter's target type (any type, when it
 * has none); `Type/id`, or an absolute URL ending in one, names that
 * resource; a canonical URL names a canonical of that URL, at any version
 * when the query names none.
 */
const referenceNames = (
  targetType: string | null,
  reference: string,
  value: ReferenceValue
): boolean =>
  ReferenceValue.$match(value, {
    Literal: ({ literalReference }) =>
      reference.includes('/')
        ? Option.exists(
            LiteralReference.parse(reference),
            ({ resourceType, id }) =>
              resourceType === literalReference.resourceType && id === literalReference.id
          )
        : reference === literalReference.id &&
          (targetType === null || targetType === literalReference.resourceType),
    Canonical: ({ url }) => url === reference || canonicalWithoutVersion(url) === reference,
  })

/** A date prefix's comparison of the searched period with a resource's (R4 § search.html#prefix). */
type DateComparison = (searched: DateSearchParam.Type, period: Period) => boolean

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

/**
 * Each date prefix's comparison. `ap` (approximately) is read as the two
 * periods overlapping.
 */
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
  ap: ({ lowerBound, upperBound }, period) =>
    openOr(period.lowerBound, (start) => DateTime.lessThanOrEqualTo(start, upperBound)) &&
    openOr(period.upperBound, (end) => DateTime.greaterThanOrEqualTo(end, lowerBound)),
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
        (coding) => Option.contains(coding.system, system) && coding.code === code
      ),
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
    Date: ({ date }) =>
      readPeriods(parameter, resource).some((period) =>
        DATE_COMPARISONS[Option.getOrElse(date.prefix, () => 'eq' as const)](date, period)
      ),
  })

/**
 * Whether `resource` passes `filter`: any of the filter's values matches any
 * value its parameter reads, by the parameter's kind.
 */
const matchesFilter = (filter: Filter, resource: StoredResource.Type): boolean =>
  filter.anyOf.some((value) => matchesValue(filter.parameter, value, resource))

export { foldedText, matchesFilter }
