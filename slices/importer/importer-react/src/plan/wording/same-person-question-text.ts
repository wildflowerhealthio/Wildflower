/**
 * Same-person question text: every word of the card that asks whether
 * several imported records are one person, or one practitioner.
 *
 * @packageDocumentation
 */
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { type Array as Arr, Data, Option } from 'effect'

import { countOf, recordList, WhereKeptRecordGoes, whereItGoesText } from './plan-text.ts'

/** Who a record of `resourceType` is of, in a sentence: a person for a Patient, a practitioner for a Practitioner. */
const entityNounOf = (resourceType: string): string =>
  resourceType === 'Practitioner' ? 'practitioner' : 'person'

/** Several of {@link entityNounOf}. */
const entityNounsOf = (resourceType: string): string =>
  resourceType === 'Practitioner' ? 'practitioners' : 'people'

/** The card's title: "Are these the same person?", "Are these the same practitioner?". */
const samePersonQuestionTitle = (resourceType: string): string =>
  `Are these the same ${entityNounOf(resourceType)}?`

/** The most the answer says of who the records are of, for {@link answeredTitle}. */
type WhoTheyAre = Data.TaggedEnum<{
  /** Every record, but for `apart` of them, is one person's, who goes by `name`. */
  OnePerson: { readonly name: string; readonly apart: number }
  /** Several of the records are one person's, and several others another's. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  SeveralPeople: Record<never, never>
  /** No two are one person's. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Separate: Record<never, never>
  /** No two were put together and some are not added, so nothing was said of who they are. */
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  NotSaid: Record<never, never>
}>

const WhoTheyAre = Data.taggedEnum<WhoTheyAre>()

/**
 * The card's title once every record is answered, in place of the question:
 * "Same person: Tyra Banks", "Same person: Tyra Banks, apart from 1 record",
 * "Separate people".
 */
const answeredTitle = (resourceType: string, whoTheyAre: WhoTheyAre): string =>
  WhoTheyAre.$match(whoTheyAre, {
    OnePerson: ({ name, apart }) =>
      `Same ${entityNounOf(resourceType)}: ${name}${apart === 0 ? '' : `, apart from ${countOf(apart, 'record')}`}`,
    SeveralPeople: () => `Several ${entityNounsOf(resourceType)}`,
    Separate: () => `Separate ${entityNounsOf(resourceType)}`,
    NotSaid: () => 'Decided record by record',
  })

/** What the card asks about, for {@link recordsAskedAboutLine}. */
interface RecordsAskedAboutText {
  readonly count: number
  readonly resourceType: string
  /** The name they may all be, when one name speaks for them. */
  readonly whom: Option.Option<string>
  /** Why some start ticked, or none ({@link LIKELY_ONES_TICKED_TEXT} and the ones after it). */
  readonly whyTicked: string
  /** Whether other records of the question were answered, so these are said to be more. */
  readonly isPartlyAnswered: boolean
}

/**
 * Under the title while records wait for an answer: how many, whom they may
 * be, and why some start ticked, or none. "4 Patient records may be Tyra
 * Banks. The likely ones start ticked." Of those an answer left: "2 more
 * Patient records may be one person. …" For the only one left, once the
 * others were decided apart from the card: "1 Patient record still needs
 * your answer."
 */
const recordsAskedAboutLine = ({
  count,
  resourceType,
  whom,
  whyTicked,
  isPartlyAnswered,
}: RecordsAskedAboutText): string =>
  count === 1
    ? `1 ${resourceType} record still needs your answer.`
    : `${count} ${isPartlyAnswered ? 'more ' : ''}${resourceType} records may be ${Option.getOrElse(whom, () => `one ${entityNounOf(resourceType)}`)}. ${whyTicked}`

/** Why some records start ticked: they are presumed to be one person's. */
const LIKELY_ONES_TICKED_TEXT = 'The likely ones start ticked.'

/** Why none starts ticked, when two of those presumed to be one person's say they are not: "None starts ticked, because hospital.har and walk-in.har have different birth dates." */
const noneTickedAsTwoDifferText = ({
  record,
  otherRecord,
  whatDiffers,
}: {
  readonly record: string
  readonly otherRecord: string
  readonly whatDiffers: WhatDiffers
}): string =>
  `None starts ticked, because ${record} and ${otherRecord} have ${DIFFERENT_BETWEEN_TWO[whatDiffers]}.`

/** Why none starts ticked, when they fall into several groups, each presumed one person's. */
const noneTickedAsSeveralText = (howMany: number, resourceType: string): string =>
  `They look like ${howMany} different ${entityNounsOf(resourceType)}, so none starts ticked.`

/** Why none starts ticked, when no two are presumed to be one person's. */
const NONE_TICKED_AS_NOT_CLEAR_TEXT = 'None starts ticked: nothing makes it clear.'

/** Said in place of why none starts ticked when one of them goes to an existing record, which the others can be put with. */
const tickToUseExistingText = (resourceType: string): string =>
  `One already goes to an existing record: tick any other that is the same ${entityNounOf(resourceType)}.`

/** What a page calls a number two records share: a health card's by its name, any other a number. */
type SharedNumberName = 'health card number' | 'number'

/** What two people's records say that cannot both be true of one person. */
type WhatDiffers = 'name' | 'birth date' | 'name and birth date'

/** What two records are a match on, for {@link whyListedText}. */
interface WhyListed {
  readonly resourceType: string
  /** The number they share; `None` when they share none. */
  readonly sharedNumber: Option.Option<SharedNumberName>
  /** What their names agree on; `None` when they agree on nothing. */
  readonly nameAgreement: Option.Option<HumanNameAgreement.Type>
  /** What says they are different people, though they share the number; `None` when nothing does. */
  readonly whatDiffers: Option.Option<WhatDiffers>
  /** The other record, named when the card lists more than the two. */
  readonly otherRecord: Option.Option<string>
}

/** How what two records have in common is listed: "number, name and birth date". */
const partList = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' })

/** What two records whose names agree so have in common: Patients compared by name were born on one day, but for those of whom one states no whole birth date. */
const nameAgreementParts = (
  resourceType: string
): ((nameAgreement: HumanNameAgreement.Type) => readonly string[]) => {
  const birthDate = resourceType === 'Patient' ? ['birth date'] : []
  return HumanNameAgreement.$match({
    FamilyAndGiven: () => ['name', ...birthDate],
    FamilyAndGivenUndated: () => ['name'],
    FamilyOnly: () => ['family name', ...birthDate],
    GivenOnly: () => ['given name', ...birthDate],
  })
}

/**
 * Why a record is listed, from its best match with another: what the two have
 * in common, and nothing the match does not say. "Same health card number,
 * name and birth date as lab.pdf", "Same name as lab.pdf, with no birth date
 * to compare", "Same identifier as lab.pdf, but a different name", "Same
 * family name".
 */
const whyListedText = ({
  resourceType,
  sharedNumber,
  nameAgreement,
  whatDiffers,
  otherRecord,
}: WhyListed): string => {
  const inCommon = [
    ...Option.toArray(
      Option.map(sharedNumber, (name) => (name === 'number' ? 'identifier' : name))
    ),
    // What differs is said in place of what the names still have in common.
    ...(Option.isSome(whatDiffers)
      ? []
      : Option.match(nameAgreement, {
          onNone: () => [],
          onSome: nameAgreementParts(resourceType),
        })),
  ]
  return [
    `Same ${partList.format(inCommon)}`,
    ...Option.toArray(Option.map(otherRecord, (other) => ` as ${other}`)),
    ...Option.toArray(Option.map(whatDiffers, (differs) => `, but a different ${differs}`)),
    ...(Option.exists(nameAgreement, HumanNameAgreement.$is('FamilyAndGivenUndated'))
      ? [', with no birth date to compare']
      : []),
  ].join('')
}

/** What a record not ticked says of those it cannot be one person with: "Different birth date from lab.pdf and clinic.har". */
const differsFromText = (
  whatDiffers: WhatDiffers,
  otherRecords: Arr.NonEmptyReadonlyArray<string>
): string => `Different ${whatDiffers} from ${recordList.format(otherRecords)}`

/** Two records that share a number and are evidently two people's, each as a sentence names it. */
interface SharedNumberOfTwoText {
  readonly record: string
  readonly otherRecord: string
  readonly sharedNumber: SharedNumberName
  readonly whatDiffers: WhatDiffers
}

/** {@link WhatDiffers} of two, in the plural. */
const DIFFERENT_BETWEEN_TWO: { readonly [Differs in WhatDiffers]: string } = {
  name: 'different names',
  'birth date': 'different birth dates',
  'name and birth date': 'different names and birth dates',
}

/**
 * The warning that records share a number though they are evidently two
 * people's, a sentence for each two, then what it can mean and what to do.
 * The number itself is never in it. "Tyra Banks from lab.pdf and Nadia Banks
 * from clinic.har have the same health card number, but different names. One
 * file may have the wrong number. Check before you combine or import them."
 */
const sharedNumberWarning = (pairs: Arr.NonEmptyReadonlyArray<SharedNumberOfTwoText>): string =>
  [
    ...pairs.map(
      ({ record, otherRecord, sharedNumber, whatDiffers }) =>
        `${record} and ${otherRecord} have the same ${sharedNumber}, but ${DIFFERENT_BETWEEN_TWO[whatDiffers]}.`
    ),
    'One file may have the wrong number. Check before you combine or import them.',
  ].join(' ')

/** Said of a record of the card that also has a card of its own, for existing records it may be. */
const ALSO_ASKED_ON_ITS_OWN_LINE = 'May also match an existing record: it has its own card below'

/** Said of a record of the card that goes to an existing record, and so cannot be ticked. */
const CANNOT_BE_TICKED_LINE = "Can't be ticked: an existing record has its identifier"

/**
 * Over the card's buttons: what becomes of the records left unticked. They
 * are saved separately, but for `askedAboutNext` of them, which may still be
 * one person and are asked about once this is answered.
 */
const leftUntickedLine = (askedAboutNext: number, resourceType: string): string =>
  askedAboutNext === 0
    ? 'Records left unticked are saved separately.'
    : `Records left unticked are saved separately. ${askedAboutNext} of them may be the same ${entityNounOf(resourceType)}, so you are asked about those next.`

/**
 * Why an answer the card was about to send is refused, of `record`, the
 * ticked record it is refused for, as its line names it: it goes into
 * another existing record than another ticked one
 * (`GoesToAnotherExistingRecord`), or it cannot be combined with them as
 * they stand (`CannotBeCombined`).
 */
type AnswerRefused = Data.TaggedEnum<{
  GoesToAnotherExistingRecord: { readonly record: string }
  CannotBeCombined: { readonly record: string }
}>

const AnswerRefused = Data.taggedEnum<AnswerRefused>()

/**
 * Over the card's buttons, once an answer is refused: why, and what to do.
 * "Tyra Banks from clinic.har goes into a different existing record from
 * another ticked record, so they can't be combined. Untick one of them, or
 * change where it goes on its own card first."
 */
const answerRefusedText: (refused: AnswerRefused) => string = AnswerRefused.$match({
  GoesToAnotherExistingRecord: ({ record }) =>
    `${record} goes into a different existing record from another ticked record, so they can't be combined. Untick one of them, or change where it goes on its own card first.`,
  CannotBeCombined: ({ record }) =>
    `${record} can't be combined with the other ticked records. Untick it and try again.`,
})

/**
 * Once the card is answered, what it says of the records linked to no one by
 * the answer: each names its person only by a number that several of the
 * card's records have, and those are not all one record. The number itself
 * is never in it. "2 records aren't linked to any person. Their files name
 * the person only by a number that more than one of these records have.
 * They are linked once all the records with that number are combined."
 */
const leftUnlinkedText = (count: number, resourceType: string): string => {
  const noun = entityNounOf(resourceType)
  return count === 1
    ? `1 record isn't linked to any ${noun}. Its file names the ${noun} only by a number that more than one of these records have. It is linked once all the records with that number are combined.`
    : `${count} records aren't linked to any ${noun}. Their files name the ${noun} only by a number that more than one of these records have. They are linked once all the records with that number are combined.`
}

/** The button that saves each record of the card as a new record. */
const KEEP_SEPARATE_LABEL = 'Keep separate'

/** The button that puts the ticked records with an existing record another of the card goes to: "Use the existing record Tyra Banks". */
const existingRecordToUseLabel = (existingRecord: string): string =>
  `Use the existing record ${existingRecord}`

/** The heading over the records of the card that still wait, once others of it were answered. */
const STILL_TO_ANSWER_HEADING = 'Still to answer'

/** The button that takes the answer back, so the records are asked about again. */
const CHANGE_ANSWER_LABEL = 'Change'

/** Records of a card that go to one place: `count` of them, whether they were combined into one, and where that is. */
interface DecidedTogetherText {
  readonly count: number
  readonly isCombined: boolean
  readonly whereItGoes: WhereKeptRecordGoes
}

/** What `count` records decided each on its own say of where they go. */
const decidedAloneSentence = (count: number, whereItGoes: WhereKeptRecordGoes): string => {
  const isOne = count === 1
  const records = countOf(count, 'record')
  return WhereKeptRecordGoes.$match(whereItGoes, {
    SavedAsNew: () => `${records} ${isOne ? 'is' : 'are'} saved separately.`,
    IntoServerRecord: ({ serverRecordTitle }) =>
      `${records} ${isOne ? 'goes' : 'go'} into the existing record ${serverRecordTitle}.`,
    NotAdded: () => `${records} ${isOne ? 'is' : 'are'} not added.`,
    NotDecided: () => `${records} ${isOne ? 'needs' : 'need'} a decision below.`,
  })
}

/**
 * The answer in words, once the records of the card are decided, a sentence
 * for each place they go. "3 records are combined into one, which is saved
 * as new. 1 record is saved separately." When none is combined and each is
 * saved as new: "Kept separate: each is saved as a new record."
 */
const answerText = (decided: readonly DecidedTogetherText[]): string => {
  const isEachSavedAsNew = decided.every(
    ({ isCombined, whereItGoes }) =>
      !isCombined && WhereKeptRecordGoes.$is('SavedAsNew')(whereItGoes)
  )
  if (isEachSavedAsNew) return 'Kept separate: each is saved as a new record.'
  return decided
    .map(({ count, isCombined, whereItGoes }) =>
      isCombined
        ? `${countOf(count, 'record')} are combined into one, which ${whereItGoesText(whereItGoes)}.`
        : decidedAloneSentence(count, whereItGoes)
    )
    .join(' ')
}

export {
  answeredTitle,
  ALSO_ASKED_ON_ITS_OWN_LINE,
  AnswerRefused,
  answerRefusedText,
  answerText,
  CANNOT_BE_TICKED_LINE,
  CHANGE_ANSWER_LABEL,
  differsFromText,
  KEEP_SEPARATE_LABEL,
  leftUnlinkedText,
  leftUntickedLine,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsSeveralText,
  NONE_TICKED_AS_NOT_CLEAR_TEXT,
  noneTickedAsTwoDifferText,
  recordsAskedAboutLine,
  samePersonQuestionTitle,
  sharedNumberWarning,
  STILL_TO_ANSWER_HEADING,
  tickToUseExistingText,
  existingRecordToUseLabel,
  WhoTheyAre,
  whyListedText,
}
export type {
  DecidedTogetherText,
  RecordsAskedAboutText,
  SharedNumberName,
  SharedNumberOfTwoText,
  WhatDiffers,
  WhyListed,
}
