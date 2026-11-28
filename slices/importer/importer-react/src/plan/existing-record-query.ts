/**
 * Existing record query: what the text typed into the existing-record
 * picker's search field asks the store for, by the type of the people
 * searched.
 *
 * @packageDocumentation
 */
import type { SearchableResourceType } from '@wildflowerhealthio/fhir-r4/clients'
import { DateSearchParam } from '@wildflowerhealthio/fhir-r4/resources'
import { ImportedRecord } from '@wildflowerhealthio/importer-fundamentals'
import { Array as Arr, Data, Option, Schema } from 'effect'

/**
 * A type of the people the existing-record picker searches, by name,
 * birth date and identifier: a record of any other type is someone's, and
 * the picker cannot yet show whose.
 */
type PersonResourceType = Extract<SearchableResourceType, 'Patient' | 'Practitioner'>

/**
 * What one search field's text asks for: every stored record of the type
 * (`Everything`, for no text); the Patients born on a date, and, for a
 * bare year, those carrying it as an identifier too (`BornOn`); the
 * people whose name holds every word, and those carrying the text as an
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
    readonly resourceType: PersonResourceType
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

/** Whether `resourceType` is a {@link PersonResourceType}. */
const isPersonResourceType = (resourceType: string): resourceType is PersonResourceType =>
  resourceType === 'Patient' || resourceType === 'Practitioner'

/**
 * The type of `record` when it is a person the existing-record picker
 * searches for: a Patient or a Practitioner; `None` for any other.
 */
const personTypeOf = (record: ImportedRecord.Type): Option.Option<PersonResourceType> =>
  Option.liftPredicate(ImportedRecord.resourceTypeOf(record), isPersonResourceType)

/** `text` as a date search value, when it is typed as a date and is one. */
const birthdateIfDate = (text: string): Option.Option<DateSearchParam.Type> =>
  DATE_TEXT.test(text) ? Schema.decodeOption(DateSearchParam.Schema)(text) : Option.none()

/**
 * What `text`, typed to find a stored record of `resourceType`, asks for.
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
const of = (resourceType: PersonResourceType, text: string): Type => {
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
          identifier: Option.liftPredicate(trimmed, () => words.length === 1),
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

export { BornOn, Everything, holdsEveryWord, match, NameOrIdentifier, of, personTypeOf, wordsOf }
export type { PersonResourceType, Type }
