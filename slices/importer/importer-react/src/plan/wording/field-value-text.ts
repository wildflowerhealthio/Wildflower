/**
 * How the import plan page shows the value of one top-level FHIR field of a
 * resource: the person fields as a reader says them, the common FHIR shapes
 * (narrative, codeable concept, coding, reference, period, quantity) by
 * what they say, and anything else as compact JSON cut short.
 *
 * @packageDocumentation
 */
import { hasValue, normalizedFieldsOf } from '@wildflowerhealthio/fhir-r4/clients'
import {
  Address,
  CodeableConcept,
  ContactPoint,
  HumanName,
  IdentifierAndReference,
  Quantity,
} from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { ChoiceGroup } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, type DateTime, Equal, Match, Option, Record, Schema } from 'effect'

/**
 * A field's value as shown: its text, and, when the text is cut short, the
 * whole of it, for a tooltip.
 */
interface ShownValue {
  readonly text: string
  readonly whole: Option.Option<string>
}

/** The longest a value shown as JSON runs before it is cut short. */
const JSON_TEXT_LIMIT = 80

/** The fields whose values are codes a reader compares character by character, shown in mono. */
const MONOSPACED_FIELDS: ReadonlySet<string> = new Set(['identifier'])

/** Whether `field`'s value is shown in mono. */
const isMonospaced = (field: string): boolean => MONOSPACED_FIELDS.has(field)

/** A resource's fields as `normalizedFieldsOf` gives them, by the resource, which nothing changes: the page shows many fields of one, and encoding it is most of the work. */
const fieldsByResource = new WeakMap<FhirResource, ReturnType<typeof normalizedFieldsOf>>()

/** `resource`'s fields (`normalizedFieldsOf`), encoded once for as long as it is held ({@link fieldsByResource}). */
const fieldsOf = (resource: FhirResource): ReturnType<typeof normalizedFieldsOf> => {
  const held = fieldsByResource.get(resource)
  if (held !== undefined) return held
  const fields = normalizedFieldsOf(resource)
  fieldsByResource.set(resource, fields)
  return fields
}

/**
 * `resource`'s wire value of `field`, as `normalizedEncode` writes it; `None`
 * when it has no value for it.
 */
const valueOf = (resource: FhirResource, field: string): Option.Option<unknown> =>
  fieldsOf(resource).pipe(
    Option.flatMap((fields) => Record.get(fields, field)),
    Option.filter(hasValue)
  )

/** Each of `parts` that says something, joined by `separator`; `None` when none does. */
const joinedText = (
  parts: readonly (string | null | undefined)[],
  separator: string
): Option.Option<string> =>
  Option.liftPredicate(
    parts
      .filter((part): part is string => part !== null && part !== undefined && part.trim() !== '')
      .join(separator),
    (text) => text !== ''
  )

/** The first of `parts` that says something; `None` when none does. */
const firstText = (parts: readonly (string | null | undefined)[]): Option.Option<string> =>
  Arr.findFirst(parts, (part) => joinedText([part], ''))

/** `text`, then the `use` a value states in brackets, when it states one. */
const withUse = (text: string, use: string | null): string =>
  use === null ? text : `${text} (${use})`

/** A list's items as text joined by `separator`, when the list decodes and every item reads. */
const listText = <A>(
  decoded: Option.Option<readonly A[]>,
  textOfItem: (item: A) => Option.Option<string>,
  separator: string
): Option.Option<string> =>
  Option.flatMap(decoded, (items) =>
    Option.flatMap(Option.all(items.map(textOfItem)), (texts) => joinedText(texts, separator))
  )

const decodeNames = Schema.decodeUnknownOption(Schema.Array(HumanName.Schema))
const decodeName = Schema.decodeUnknownOption(HumanName.Schema)
const decodeAddresses = Schema.decodeUnknownOption(Schema.Array(Address.Schema))
const decodeContactPoints = Schema.decodeUnknownOption(Schema.Array(ContactPoint.Schema))
const decodeIdentifiers = Schema.decodeUnknownOption(
  Schema.Array(IdentifierAndReference.IdentifierSchema)
)
const decodeList = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))

/** A name as it is shown, then its `use` when it states one: "Tyra Banks (official)". */
const nameTextOf = (
  now: DateTime.DateTime,
  name: typeof HumanName.Schema.Type
): Option.Option<string> =>
  Option.map(Option.fromNullable(HumanName.displayName([name], now)), (text) =>
    withUse(text, name.use)
  )

/**
 * A name in full, then its `use` when it states one: "Dr. Tyra Banks Jr
 * (official)". It is its prefixes, given names, family name and suffixes
 * when it has a given or a family name, so names that differ only by a
 * title or a suffix read apart, and a name that took a title from another
 * shows it though its `text` was written before; else its `text`.
 */
const fullNameTextOf = (name: typeof HumanName.Schema.Type): Option.Option<string> =>
  Option.map(
    Option.orElse(
      Option.flatMap(joinedText([...name.given, name.family], ' '), () =>
        joinedText([...name.prefix, ...name.given, name.family, ...name.suffix], ' ')
      ),
      () => joinedText([name.text], '')
    ),
    (text) => withUse(text, name.use)
  )

/** An address as one line: its `text`, else its lines, city, state, postal code and country, then its `use`. */
const addressTextOf = (address: typeof Address.Schema.Type): Option.Option<string> =>
  Option.orElse(joinedText([address.text], ''), () =>
    joinedText(
      [...address.line, address.city, address.state, address.postalCode, address.country],
      ', '
    )
  ).pipe(Option.map((text) => withUse(text, address.use)))

/** A contact point as its system and value, then its `use`: "phone 416-555-0100 (home)". */
const contactPointTextOf = (contactPoint: typeof ContactPoint.Schema.Type): Option.Option<string> =>
  Option.map(joinedText([contactPoint.system, contactPoint.value], ' '), (text) =>
    withUse(text, contactPoint.use)
  )

/** One way to read a value of a common FHIR shape as text; `None` when the value is not of it. */
type ShapeReader = (value: unknown) => Option.Option<string>

/** A reader of the values `schema` decodes, read by `shownValueOf`. */
const shapeReader =
  <A, I>(
    schema: Schema.Schema<A, I>,
    shownValueOf: (decoded: A) => Option.Option<string>
  ): ShapeReader =>
  (value) =>
    Option.flatMap(Schema.decodeUnknownOption(schema)(value), shownValueOf)

const OptionalString = Schema.optional(Schema.String)

/**
 * The common FHIR shapes, in the order they are tried, each read only when
 * it says something: a string, number or boolean as itself; a Narrative
 * (`div`) as "Narrative"; a CodeableConcept as fhir-r4 shows it
 * (`CodeableConcept.labelOrCode`: its `text`, else a coding's `display`,
 * else a coding's `code`); anything else with a `text` as it; a Quantity
 * as fhir-r4 shows it (`Quantity.text`: its comparator and value, then its
 * unit, else its code), read before a Coding since both may carry a `code`;
 * a Coding as its `display`, else its `code`; a Reference as its `display`,
 * else its `reference`, else its identifier's value; a Period as its start
 * and end, as stored.
 *
 * @remarks
 * A resource's one-line summary (`describe-resource.ts`) shows a
 * CodeableConcept and a Quantity by the same two fhir-r4 rules, so a value
 * reads the same in a row's title and in a difference.
 */
const SHAPE_READERS: readonly ShapeReader[] = [
  shapeReader(Schema.Union(Schema.String, Schema.Number, Schema.Boolean), (scalar) =>
    Option.some(String(scalar))
  ),
  shapeReader(Schema.Struct({ div: Schema.String }), () => Option.some('Narrative')),
  shapeReader(
    Schema.Struct({
      coding: Schema.Array(Schema.Struct({ display: OptionalString, code: OptionalString })),
      text: OptionalString,
    }),
    CodeableConcept.labelOrCode
  ),
  shapeReader(Schema.Struct({ text: Schema.String }), ({ text }) => firstText([text])),
  shapeReader(
    Schema.Struct({
      value: Schema.Number,
      comparator: OptionalString,
      unit: OptionalString,
      code: OptionalString,
    }),
    Quantity.text
  ),
  shapeReader(
    Schema.Struct({ code: Schema.String, display: OptionalString }),
    ({ code, display }) => firstText([display, code])
  ),
  shapeReader(
    Schema.Struct({
      display: OptionalString,
      reference: OptionalString,
      identifier: Schema.optional(Schema.Struct({ value: OptionalString })),
    }),
    ({ display, reference, identifier }) => firstText([display, reference, identifier?.value])
  ),
  shapeReader(Schema.Struct({ start: OptionalString, end: OptionalString }), ({ start, end }) =>
    Option.map(firstText([start, end]), () => `${start ?? ''} – ${end ?? ''}`.trim())
  ),
]

/** `value` as text by the first of {@link SHAPE_READERS} that reads it; `None` when none does. */
const shapeTextOf = (value: unknown): Option.Option<string> =>
  Arr.findFirst(SHAPE_READERS, (read) => read(value))

/** A list of common FHIR shapes as their texts joined; one value as its text. */
const shapesTextOf = (value: unknown): Option.Option<string> =>
  Option.match(decodeList(value), {
    onNone: () => shapeTextOf(value),
    onSome: (items) => listText(Option.some(items), shapeTextOf, ', '),
  })

/** `value` as compact JSON, cut short past {@link JSON_TEXT_LIMIT} characters, the whole kept. */
const shownAsJson = (value: unknown): ShownValue => {
  const json = JSON.stringify(value)
  return json.length <= JSON_TEXT_LIMIT
    ? { text: json, whole: Option.none() }
    : { text: `${json.slice(0, JSON_TEXT_LIMIT - 1)}…`, whole: Option.some(json) }
}

/** "1 extension", "3 extensions". */
const extensionsText = (count: number): string =>
  `${count} ${count === 1 ? 'extension' : 'extensions'}`

/**
 * `value`, the wire value of `field`, as shown: a `name` as each name shown,
 * an `address` as its lines, `telecom` as each system and value, each with
 * its `use` when it states one; `identifier` as the values; `extension` as
 * how many there are; any other field by its shape ({@link SHAPE_READERS}),
 * a list's items joined. A value that does not read is compact JSON, cut
 * short.
 */
const shownValueOfWire = (now: DateTime.DateTime, field: string, value: unknown): ShownValue =>
  Option.match(readTextOf(now, field, value), {
    onNone: () => shownAsJson(value),
    onSome: (text): ShownValue => ({ text, whole: Option.none() }),
  })

/**
 * `value` read as text by the reading of `field` ({@link shownValueOfWire});
 * `None` when it does not read.
 */
const readTextOf = (now: DateTime.DateTime, field: string, value: unknown): Option.Option<string> =>
  Match.value(field).pipe(
    Match.when('name', () => listText(decodeNames(value), (name) => nameTextOf(now, name), '; ')),
    Match.when('address', () => listText(decodeAddresses(value), addressTextOf, '; ')),
    Match.when('telecom', () => listText(decodeContactPoints(value), contactPointTextOf, ', ')),
    Match.when('identifier', () =>
      listText(decodeIdentifiers(value), ({ value: text }) => Option.fromNullable(text), ', ')
    ),
    Match.when('extension', () =>
      Option.map(decodeList(value), (extensions) => extensionsText(extensions.length))
    ),
    Match.orElse(() => shapesTextOf(value))
  )

/**
 * `entry`, one value of `field` or one entry of its list, as shown: a name
 * in full, with its titles and suffixes ({@link fullNameTextOf}); any other
 * read as a list of it, so an address reads as the field's list does, and a
 * scalar as itself; an `extension` entry, and one that does not read, as
 * compact JSON, cut short.
 */
const shownEntryOfWire = (now: DateTime.DateTime, field: string, entry: unknown): ShownValue =>
  Option.match(entryTextOf(now, field, entry), {
    onNone: () => shownAsJson(entry),
    onSome: (text): ShownValue => ({ text, whole: Option.none() }),
  })

/** `entry`, one value of `field` or one entry of its list, read as text ({@link shownEntryOfWire}); `None` when it does not read. */
const entryTextOf = (
  now: DateTime.DateTime,
  field: string,
  entry: unknown
): Option.Option<string> =>
  Match.value(field).pipe(
    Match.when('extension', () => Option.none()),
    Match.when('name', () => Option.flatMap(decodeName(entry), (name) => fullNameTextOf(name))),
    Match.orElse(() => readTextOf(now, field, [entry]))
  )

/** `resource`'s value of `field` as shown ({@link shownValueOfWire}); `None` when it has no value for it. */
const shownValueOf = (
  now: DateTime.DateTime,
  resource: FhirResource,
  field: string
): Option.Option<ShownValue> =>
  Option.map(valueOf(resource, field), (value) => shownValueOfWire(now, field, value))

/** `resource`'s value of `field` shown as compact JSON, cut short; `None` when it has no value for it. */
const shownAsJsonOf = (resource: FhirResource, field: string): Option.Option<ShownValue> =>
  Option.map(valueOf(resource, field), shownAsJson)

/**
 * Whether `left`'s and `right`'s values of `field` read the same
 * ({@link shownValueOf}): both absent, or the same text, however they differ.
 */
const readAlike = (
  now: DateTime.DateTime,
  field: string,
  left: FhirResource,
  right: FhirResource
): boolean =>
  Equal.equals(
    Option.map(shownValueOf(now, left, field), ({ text }) => text),
    Option.map(shownValueOf(now, right, field), ({ text }) => text)
  )

/**
 * What `existing` states in another form of `field`'s choice element
 * (`ChoiceGroup.otherFormsOf`), as shown after that form's name:
 * `deceasedBoolean: false` for `deceasedDateTime`. `None` when `field` is
 * no form of one, or `existing` states none of the others.
 */
const shownInAnotherFormOf = (
  now: DateTime.DateTime,
  existing: FhirResource,
  field: string
): Option.Option<ShownValue> =>
  Arr.findFirst(ChoiceGroup.otherFormsOf(existing.resourceType, field), (form) =>
    Option.map(shownValueOf(now, existing, form), ({ text, whole }): ShownValue => ({
      text: `${form}: ${text}`,
      whole,
    }))
  )

/**
 * The values as shown of a field `existing` and `incoming` differ on: each as
 * {@link shownValueOf}, unless they read alike, when each is its JSON, so a
 * reader sees what differs. Where `existing` has no value for the field and
 * states its choice element in another form, that is its value
 * ({@link shownInAnotherFormOf}): taking the field replaces it.
 */
const differenceValuesOf = (
  now: DateTime.DateTime,
  field: string,
  existing: FhirResource,
  incoming: FhirResource
): {
  readonly existing: Option.Option<ShownValue>
  readonly incoming: Option.Option<ShownValue>
} =>
  readAlike(now, field, existing, incoming)
    ? { existing: shownAsJsonOf(existing, field), incoming: shownAsJsonOf(incoming, field) }
    : {
        existing: Option.orElse(shownValueOf(now, existing, field), () =>
          shownInAnotherFormOf(now, existing, field)
        ),
        incoming: shownValueOf(now, incoming, field),
      }

export {
  differenceValuesOf,
  isMonospaced,
  shownAsJsonOf,
  readAlike,
  shownEntryOfWire,
  shownValueOf,
  shownValueOfWire,
  valueOf,
}
export type { ShownValue }
