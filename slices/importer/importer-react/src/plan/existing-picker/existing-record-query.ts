/**
 * Existing record query: what the text typed into the existing-record
 * picker's search field asks the server for, by the type searched, and the
 * one list of the types it has a query for. A row or card asks it whether
 * to link into the picker, the picker and its search are typed by it, and
 * the picker's text by type is keyed by it, so the compiler asks each of
 * them about a type added here.
 *
 * @packageDocumentation
 */
import type { SearchableResourceType } from '@wildflowerhealthio/fhir-r4/clients'
import { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { type IncomingRecord, IncomingResource } from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Data, Option, Schema } from 'effect'

/**
 * The types an existing-record query can be made for: those {@link of} has
 * a rule for, a Patient and a Practitioner, found by name, birth date and
 * identifier. A record of any other type is someone's, and the picker
 * cannot yet show whose.
 */
const QUERIABLE_RESOURCE_TYPES = [
  'Patient',
  'Practitioner',
] as const satisfies readonly SearchableResourceType[]

/** A resource type an existing-record query can be made for. */
type QueriableResourceType = (typeof QUERIABLE_RESOURCE_TYPES)[number]

/**
 * What one search field's text asks for: every server record of the type
 * (`Everything`, for no text); the Patients born on a date, and, for a
 * bare year, those carrying it as an identifier too (`BornOn`); the
 * records whose name holds every word, and those carrying the text as an
 * identifier when it is one word (`NameOrIdentifier`).
 */
type Type = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Everything: Record<never, never>
  BornOn: {
    readonly birthdate: DateSearchParam.Type
    readonly words: Arr.NonEmptyReadonlyArray<string>
    /** The text as an identifier value, when it is a bare year: four digits may be either. */
    readonly identifier: Option.Option<string>
  }
  NameOrIdentifier: {
    readonly resourceType: QueriableResourceType
    readonly words: Arr.NonEmptyReadonlyArray<string>
    /** The text as an identifier value, when it is one word. */
    readonly identifier: Option.Option<string>
  }
}>

const { Everything, BornOn, NameOrIdentifier, $match: match } = Data.taggedEnum<Type>()

/** A date as a person types it: a year, a year and month, or a whole date. */
const DATE_TEXT = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u

/** A bare year, which may as well be an identifier's value. */
const YEAR_TEXT = /^\d{4}$/u

/** Whether `resourceType` is a {@link QueriableResourceType}. */
const isQueriableResourceType = Schema.is(Schema.Literal(...QUERIABLE_RESOURCE_TYPES))

/**
 * The type of `record` when an existing-record query can be made for it,
 * which is when the existing-record picker can be opened for it; `None`
 * for a record of any other type.
 */
const queriableResourceTypeOf = (
  record: IncomingRecord.Type
): Option.Option<QueriableResourceType> =>
  Option.liftPredicate(IncomingResource.resourceTypeOf(record), isQueriableResourceType)

/** `text` as a date search value, when it is typed as a date and is one. */
const birthdateIfDate = (text: string): Option.Option<DateSearchParam.Type> =>
  DATE_TEXT.test(text) ? Schema.decodeOption(DateSearchParam.Schema)(text) : Option.none()

/**
 * What `text`, typed to find a server record of `resourceType`, asks for.
 *
 * @remarks
 * Blank text asks for every record. For a Patient, text typed as a date
 * (`1990`, `1990-01`, `1990-01-02`) asks for those born on it, within the
 * year or month for a partial one, and a bare year also for those carrying
 * it as an identifier's value. For a
 * Patient or a Practitioner, any other text asks for those whose name holds
 * each of its words, and, when it is one word, also for those carrying it
 * as an identifier's value.
 */
const fromSearchText = (resourceType: QueriableResourceType, text: string): Type => {
  const trimmed = text.trim()
  const words = trimmed.split(/\s+/u).filter((word) => word !== '')
  if (!Arr.isNonEmptyReadonlyArray(words)) return Everything()
  return Option.match(
    Option.filter(birthdateIfDate(trimmed), () => resourceType === 'Patient'),
    {
      onSome: (birthdate): Type =>
        BornOn({
          birthdate,
          words,
          identifier: Option.liftPredicate(trimmed, (year) => YEAR_TEXT.test(year)),
        }),
      onNone: (): Type =>
        NameOrIdentifier({
          resourceType,
          words,
          identifier: words.length === 1 ? Option.some(trimmed) : Option.none(),
        }),
    }
  )
}

/** The words a record's text must each hold to be shown for `query`; none for every record. */
const wordsOf = (query: Type): readonly string[] =>
  match(query, {
    Everything: (): readonly string[] => [],
    BornOn: ({ words }) => words,
    NameOrIdentifier: ({ words }) => words,
  })

/** `text` as a search compares it: lower case, without accents. */
const folded = (text: string): string =>
  text.normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase()

/** Whether `text` holds each of `words`, case and accents aside; any text holds no words. */
const holdsEveryWord = (words: readonly string[], text: string): boolean => {
  const foldedText = folded(text)
  return words.every((word) => foldedText.includes(folded(word)))
}

export {
  BornOn,
  Everything,
  fromSearchText,
  holdsEveryWord,
  match,
  NameOrIdentifier,
  queriableResourceTypeOf,
  wordsOf,
}
export type { QueriableResourceType, Type }
