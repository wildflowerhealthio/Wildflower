/**
 * Same-person question text: what the import plan page says of imported
 * records that may be one person, on their question's card, on each
 * record's row and in its sheet.
 *
 * @packageDocumentation
 */
import type { Array as Arr } from 'effect'

import { recordList } from './plan-text.ts'

/** The card's title. */
const SAME_PERSON_QUESTION = 'Are these the same person?'

/** What a record whose file states no birth date says in its place. */
const NO_BIRTH_DATE = 'No birth date'

/** What the page calls an identifier two records share: a health card's by its name, any other an identifier. */
type SharedIdentifierName = 'health card number' | 'identifier'

/** Why a record is listed: "Same health card number as lab.har and clinic.har". */
const sameIdentifierText = (
  identifierName: SharedIdentifierName,
  others: Arr.NonEmptyReadonlyArray<string>
): string => `Same ${identifierName} as ${recordList.format(others)}`

/** What says a record may be someone else: "Different birth date from lab.har and clinic.har". */
const differentBirthDateText = (others: Arr.NonEmptyReadonlyArray<string>): string =>
  `Different birth date from ${recordList.format(others)}`

/** The warning that ticked records state several birth dates. */
const birthDatesAtOddsWarning = (birthDates: readonly string[]): string =>
  `The ticked records have different birth dates: ${recordList.format(birthDates)}.`

/** The warning that ticked records state names no one person goes by. */
const namesAtOddsWarning = (names: readonly string[]): string =>
  `The ticked records have different names: ${recordList.format(names)}.`

/** The heading over what the ticked records make together. */
const COMBINED_RECORD_HEADING = 'Combined record'

/** How many identifiers the combined record has. */
const IDENTIFIERS_TERM = 'Identifiers'

/** In place of the files a field of the combined record is from, once the reviewer changed it. */
const EDITED_FIELD = 'edited'

/** The disclosure that holds the combined record's JSON to edit. */
const SHOW_JSON_LABEL = 'Show the JSON'

/** Over the combined record's JSON: what an edit of it cannot change. */
const COMBINED_RECORD_JSON_HELP =
  'You can change anything but the resourceType, id and identifiers.'

/** Over the combined record's JSON when the records make no record together: it is the kept record's alone. */
const notCombinedText = (keptRecord: string): string =>
  `The contents of these records could not be put together, so this is ${keptRecord} alone, with the identifiers of them all. Add what you need from the others in the JSON.`

/** Under a refused edit once the answer is confirmed: what the import writes meanwhile. */
const LAST_GOOD_JSON_LINE = 'Until this is fixed, the last version that could be used is imported.'

/** Who those left unticked are while two or more are ticked, whatever is chosen for them: "The 2 unticked records are each their own person." */
const untickedText = (unticked: number): string =>
  unticked === 1
    ? 'The unticked record is its own person.'
    : `The ${unticked} unticked records are each their own person.`

/** The card's button, by what is ticked: "Combine these 2 records", "Keep all 4 separate". */
const answerLabel = ({
  ticked,
  asked,
}: {
  readonly ticked: number
  /** How many records the question asks about. */
  readonly asked: number
}): string => {
  if (ticked > 1) return `Combine these ${ticked} records`
  return asked === 2 ? 'Keep both separate' : `Keep all ${asked} separate`
}

/** What the card says once the answer is confirmed, by how many records are combined: "3 records combined into one new person. Change the ticks to change this." */
const answeredText = (ticked: number): string =>
  `${
    ticked > 1 ? `${ticked} records combined into one new person` : 'No records combined'
  }. Change the ticks to change this.`

/** The title of the confirm before a tick rebuilds a combined record the reviewer edited. */
const REBUILD_QUESTION = 'Rebuild the combined record?'

/** Under {@link REBUILD_QUESTION}: what is lost. */
const REBUILD_LOSS_LINE = 'Changing who’s included rebuilds this record. Your edits will be lost.'

/** The confirm's action. */
const REBUILD_LABEL = 'Rebuild'

/** What a record's row says in place of its choice, by the name the combined person is saved under: "This record is being combined above into Tyra Banks." */
const combinedAboveText = (savedAs: string): string =>
  `This record is being combined above into ${savedAs}.`

/** {@link combinedAboveText} in the record's sheet, which the card is not above. */
const combinedText = (savedAs: string): string => `This record is being combined into ${savedAs}.`

/** On the card, once a read again asked its question afresh and lost what was typed in the combined record's JSON and not yet in the plan. */
const TYPED_JSON_LOST_LINE =
  'The files were read again, so what you had typed in the combined record’s JSON was lost.'

/** The link beside {@link combinedAboveText}, to the question's card. */
const GO_TO_QUESTION_LABEL = 'Go to the question'

export {
  answeredText,
  answerLabel,
  birthDatesAtOddsWarning,
  combinedAboveText,
  combinedText,
  COMBINED_RECORD_HEADING,
  COMBINED_RECORD_JSON_HELP,
  differentBirthDateText,
  EDITED_FIELD,
  GO_TO_QUESTION_LABEL,
  IDENTIFIERS_TERM,
  LAST_GOOD_JSON_LINE,
  namesAtOddsWarning,
  NO_BIRTH_DATE,
  notCombinedText,
  REBUILD_LABEL,
  REBUILD_LOSS_LINE,
  REBUILD_QUESTION,
  SAME_PERSON_QUESTION,
  sameIdentifierText,
  SHOW_JSON_LABEL,
  TYPED_JSON_LOST_LINE,
  untickedText,
}
export type { SharedIdentifierName }
