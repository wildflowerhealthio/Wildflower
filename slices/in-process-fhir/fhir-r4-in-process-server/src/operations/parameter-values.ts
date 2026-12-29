import { DateSearchParam, LiteralReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, DateTime, Option, pipe, Record as Rec, Schema } from 'effect'

import type * as SearchParameter from '../entities/search-parameter.ts'
import * as StoredResource from '../entities/stored-resource.ts'

/**
 * What a search parameter reads from a stored resource: the values its
 * elements hold, as its kind sees them. A value its kind cannot read (a
 * number where a code goes) is no value.
 *
 * @packageDocumentation
 */

/** A code a `token` parameter reads, and the system it is in when it names one. */
interface Coding {
  readonly system: Option.Option<string>
  readonly code: string
}

/** What a `reference` parameter reads: a `Reference`'s literal, or a `canonical`'s URL. */
type ReferenceValue = Data.TaggedEnum<{
  Literal: { readonly literalReference: LiteralReference.Type }
  Canonical: { readonly url: string }
}>

const ReferenceValue = Data.taggedEnum<ReferenceValue>()

/** The period a `date` parameter reads: `None` for a bound a `Period` leaves open. */
interface Period {
  readonly lowerBound: Option.Option<DateTime.Utc>
  readonly upperBound: Option.Option<DateTime.Utc>
}

/** A `code`, `Coding`, `CodeableConcept` or `Identifier`, as far as a token reads it. */
const TokenElement = Schema.Union(
  Schema.String,
  Schema.Struct({
    system: Schema.optional(Schema.String),
    code: Schema.optional(Schema.String),
    value: Schema.optional(Schema.String),
    coding: Schema.optional(
      Schema.Array(
        Schema.Struct({
          system: Schema.optional(Schema.String),
          code: Schema.optional(Schema.String),
        })
      )
    ),
  })
)

/** A `Reference`, or a `canonical` URL. */
const ReferenceElement = Schema.Union(
  Schema.String,
  Schema.Struct({ reference: Schema.optional(Schema.String) })
)

/** A string, or the parts of a `HumanName` or an `Address` a string search reads. */
const StringElement = Schema.Union(
  Schema.String,
  Schema.Struct({
    family: Schema.optional(Schema.String),
    given: Schema.optional(Schema.Array(Schema.String)),
    text: Schema.optional(Schema.String),
    line: Schema.optional(Schema.Array(Schema.String)),
    city: Schema.optional(Schema.String),
    district: Schema.optional(Schema.String),
    state: Schema.optional(Schema.String),
    postalCode: Schema.optional(Schema.String),
    country: Schema.optional(Schema.String),
  })
)

/** A `date`, `dateTime` or `instant`, or a `Period`. */
const DateElement = Schema.Union(
  Schema.String,
  Schema.Struct({ start: Schema.optional(Schema.String), end: Schema.optional(Schema.String) })
)

const decodeJsonObject = Schema.decodeUnknownOption(
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)

/** The values `field` holds on each of `values`, a list's items each one value. */
const valuesOfField = (values: readonly unknown[], field: string): readonly unknown[] =>
  values.flatMap((value) =>
    pipe(
      decodeJsonObject(value),
      Option.flatMap(Rec.get(field)),
      Option.toArray,
      Arr.flatMap(Arr.ensure)
    )
  )

/** The values `parameter`'s elements hold on `resource`, each decoded by `element`, dropped when it does not decode. */
const elementValues = <A>(
  element: Schema.Schema<A>,
  parameter: SearchParameter.Type,
  resource: StoredResource.Type
): readonly A[] => {
  const resourceAsValues: readonly unknown[] = [StoredResource.jsonOf(resource)]
  const decodeElement = Schema.decodeUnknownOption(element)
  return parameter.elements.flatMap((path) =>
    Arr.filterMap(Arr.reduce(path.split('.'), resourceAsValues, valuesOfField), (value) =>
      decodeElement(value)
    )
  )
}

/** A coding of `code` in `system`, when there is a code. */
const codingIfCoded = (system: string | undefined, code: string | undefined): readonly Coding[] =>
  pipe(
    Option.fromNullable(code),
    Option.map((presentCode) => ({ system: Option.fromNullable(system), code: presentCode })),
    Option.toArray
  )

/** The codes `parameter` reads on `resource`. */
const readCodings = (
  parameter: SearchParameter.Type,
  resource: StoredResource.Type
): readonly Coding[] =>
  elementValues(TokenElement, parameter, resource).flatMap((element) =>
    typeof element === 'string'
      ? [{ system: Option.none(), code: element }]
      : [
          ...codingIfCoded(element.system, element.code ?? element.value),
          ...(element.coding ?? []).flatMap(({ system, code }) => codingIfCoded(system, code)),
        ]
  )

/** The references `parameter` reads on `resource`; a `Reference` whose literal names no resource (`#contained`, `urn:uuid:…`) is none. */
const readReferences = (
  parameter: SearchParameter.Type,
  resource: StoredResource.Type
): readonly ReferenceValue[] =>
  elementValues(ReferenceElement, parameter, resource).flatMap(
    (element): readonly ReferenceValue[] =>
      typeof element === 'string'
        ? [ReferenceValue.Canonical({ url: element })]
        : pipe(
            Option.fromNullable(element.reference),
            Option.flatMap(LiteralReference.parse),
            Option.map((literalReference) => ReferenceValue.Literal({ literalReference })),
            Option.toArray
          )
  )

/** The strings `parameter` reads on `resource`: a name's family, given names and text, an address's parts. */
const readStrings = (
  parameter: SearchParameter.Type,
  resource: StoredResource.Type
): readonly string[] =>
  elementValues(StringElement, parameter, resource).flatMap((element) =>
    typeof element === 'string'
      ? [element]
      : Arr.filter(
          [
            element.family,
            ...(element.given ?? []),
            element.text,
            ...(element.line ?? []),
            element.city,
            element.district,
            element.state,
            element.postalCode,
            element.country,
          ],
          (part) => part !== undefined
        )
  )

const decodeDateSearchValue = Schema.decodeOption(DateSearchParam.Schema)

/** The zone the server reads a date written with no time in. It has no viewer, so UTC. */
const SERVER_TIME_ZONE = DateTime.zoneMakeOffset(0)

/** The period a `date`, `dateTime` or `instant` names: its precision's whole span, in {@link SERVER_TIME_ZONE}. */
const periodOfDate = (date: string): Option.Option<Period> =>
  Option.map(decodeDateSearchValue(date), (searchValue) => {
    const { lowerBound, upperBound } = DateSearchParam.boundsIn(SERVER_TIME_ZONE, searchValue)
    return { lowerBound: Option.some(lowerBound), upperBound: Option.some(upperBound) }
  })

/** The periods `parameter` reads on `resource`. */
const readPeriods = (
  parameter: SearchParameter.Type,
  resource: StoredResource.Type
): readonly Period[] =>
  elementValues(DateElement, parameter, resource).flatMap((element) =>
    typeof element === 'string'
      ? Option.toArray(periodOfDate(element))
      : [
          {
            lowerBound: pipe(
              Option.fromNullable(element.start),
              Option.flatMap(periodOfDate),
              Option.flatMap(({ lowerBound }) => lowerBound)
            ),
            upperBound: pipe(
              Option.fromNullable(element.end),
              Option.flatMap(periodOfDate),
              Option.flatMap(({ upperBound }) => upperBound)
            ),
          },
        ]
  )

export {
  type Coding,
  type Period,
  readCodings,
  readPeriods,
  readReferences,
  readStrings,
  ReferenceValue,
  SERVER_TIME_ZONE,
}
