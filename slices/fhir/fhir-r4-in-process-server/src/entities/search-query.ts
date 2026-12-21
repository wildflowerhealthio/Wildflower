import { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Match, type Option, Schema, String as Str } from 'effect'

import * as Refusal from './refusal.ts'
import type * as SearchParameter from './search-parameter.ts'

/**
 * One search of one resource type, read from a query string or a form:
 * every filter must pass, the matches are sorted, and one page is answered.
 *
 * @packageDocumentation
 */

/**
 * One value a filter compares a parameter's values with, read by the
 * parameter's kind (R4 § search.html#ptypes). Reserved characters a value
 * escapes with a backslash (`\,` `\|` `\$` `\\`, R4 § search.html#escaping)
 * are read as themselves.
 */
type FilterValue = Data.TaggedEnum<{
  /** A token written as a bare `code`: that code, in any system. */
  CodeInAnySystem: { readonly code: string }
  /** A token written as `|code`: that code, with no system. */
  CodeWithoutSystem: { readonly code: string }
  /** A token written as `system|code`. */
  CodeInSystem: { readonly system: string; readonly code: string }
  /** A token written as `system|`: any code in that system. */
  AnyCodeInSystem: { readonly system: string }
  /** A reference written as `Type/id`, a bare `id`, or a canonical URL. */
  Reference: { readonly reference: string }
  /** A string: the start of a value. */
  StringStart: { readonly start: string }
  /** A date: its prefix and the period its value names. */
  Date: { readonly date: DateSearchParam.Type }
}>

const FilterValue = Data.taggedEnum<FilterValue>()

/** One search parameter with the values the query gave it: a resource passes if any value matches. */
interface Filter {
  readonly parameter: SearchParameter.Type
  /** The parameter's value as the query wrote it, which a `next` link repeats. */
  readonly written: string
  /** The comma-separated alternatives, each read by the parameter's kind. */
  readonly anyOf: Arr.NonEmptyReadonlyArray<FilterValue>
}

/** One `_sort` key: a parameter and a direction (`-date` is descending). */
interface SortKey {
  readonly parameter: SearchParameter.Type
  readonly direction: 'ascending' | 'descending'
}

interface SearchQuery {
  readonly resourceType: string
  /** Every filter must pass. The same parameter given twice is two filters. */
  readonly filters: readonly Filter[]
  /** In priority order. Ties, and an unsorted search, fall back to id order so pages are stable. */
  readonly sortKeys: readonly SortKey[]
  /** `_count`: the most matches a page carries, or `None` for every match on one page. */
  readonly pageSize: Option.Option<number>
  /** `_cursor`: how many matches the earlier pages carried. */
  readonly pageOffset: number
}

/** A `,` or `|` no backslash escapes: one after an even run of backslashes. */
const UNESCAPED_COMMA = /(?<=(?:^|[^\\])(?:\\\\)*),/u
const UNESCAPED_BAR = /(?<=(?:^|[^\\])(?:\\\\)*)\|/u

/** `escaped` with each backslash escape read as the character it escapes. */
const unescaped = (escaped: string): string => escaped.replaceAll(/\\(.)/gu, '$1')

/** Why an alternative names no value: the parameter's kind cannot read it. */
type Unreadable = 'unreadable'

const UNREADABLE: Either.Either<never, Unreadable> = Either.left('unreadable')

/** `written`, unescaped, when it holds something to compare with. */
const nonEmptyUnescaped = (written: string): Either.Either<string, Unreadable> =>
  Either.liftPredicate(unescaped(written), Str.isNonEmpty, () => 'unreadable' as const)

/** A token written with a `|`, read by which of its sides are empty. */
const tokenValueFromSides = (
  system: string,
  code: string
): Either.Either<FilterValue, Unreadable> =>
  Match.value({ system, code }).pipe(
    Match.when({ system: '', code: '' }, () => UNREADABLE),
    Match.when({ system: '' }, () => Either.right(FilterValue.CodeWithoutSystem({ code }))),
    Match.when({ code: '' }, () => Either.right(FilterValue.AnyCodeInSystem({ system }))),
    Match.orElse(() => Either.right(FilterValue.CodeInSystem({ system, code })))
  )

/** A token alternative as written, read by whether it has an unescaped `|`; more than one names nothing. */
const tokenValueOf = (written: string): Either.Either<FilterValue, Unreadable> => {
  const [systemOrCode, ...afterBar] = Str.split(written, UNESCAPED_BAR)
  return Arr.match(afterBar, {
    onEmpty: () =>
      Either.map(nonEmptyUnescaped(systemOrCode), (code) => FilterValue.CodeInAnySystem({ code })),
    onNonEmpty: ([code, ...pastSecondBar]) =>
      Arr.isEmptyReadonlyArray(pastSecondBar)
        ? tokenValueFromSides(unescaped(systemOrCode), unescaped(code))
        : UNREADABLE,
  })
}

const decodeDateSearchValue = Schema.decodeEither(DateSearchParam.Schema)

/** One alternative as written, read by `kind`. */
const readFilterValue = (
  kind: SearchParameter.Kind,
  written: string
): Either.Either<FilterValue, Unreadable> =>
  Match.value(kind).pipe(
    Match.when('token', () => tokenValueOf(written)),
    Match.when('reference', () =>
      Either.map(nonEmptyUnescaped(written), (reference) => FilterValue.Reference({ reference }))
    ),
    Match.when('string', () =>
      Either.map(nonEmptyUnescaped(written), (start) => FilterValue.StringStart({ start }))
    ),
    Match.when('date', () =>
      decodeDateSearchValue(written).pipe(
        Either.mapBoth({
          onLeft: (): Unreadable => 'unreadable',
          onRight: (date) => FilterValue.Date({ date }),
        })
      )
    ),
    Match.exhaustive
  )

/**
 * `parameter` filtered by `written`, the value a query gave it: each of its
 * comma-separated alternatives read by the parameter's kind. Refused when
 * an alternative is not one the kind can read.
 */
const readFilter = (
  parameter: SearchParameter.Type,
  written: string
): Either.Either<Filter, Refusal.Type> =>
  Either.all(
    Arr.map(Str.split(written, UNESCAPED_COMMA), (alternative) =>
      readFilterValue(parameter.kind, alternative)
    )
  ).pipe(
    Either.mapBoth({
      onLeft: () => Refusal.MalformedSearchValue({ name: parameter.name, value: written }),
      onRight: (anyOf) => ({ parameter, written, anyOf }),
    })
  )

export { type Filter, readFilter, FilterValue, type SortKey, type SearchQuery as Type }
