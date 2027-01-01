/**
 * Same-person question text: every word of the card that asks whether
 * several imported records are one person, or one practitioner.
 *
 * @packageDocumentation
 */
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { CombineRefusal } from '@wildflowerhealthio/importer-core/review'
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
  /** No two were put together and some are not added or still need a decision, so nothing was said of who they are. */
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
    NotSaid: () => 'Each decided on its own',
  })

/** What the card asks about, for {@link recordsAskedAboutLine}. */
interface RecordsAskedAboutText {
  readonly count: number
  readonly resourceType: string
  /** The name they may all be, when one name speaks for them. */
  readonly whom: Option.Option<string>
  /** Why some start ticked, or none, or what ticking does ({@link LIKELY_ONES_TICKED_TEXT} and the ones after it); `None` when there is nothing to say of the ticks. */
  readonly whyTicked: Option.Option<string>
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
  [
    count === 1
      ? `1 ${resourceType} record still needs your answer.`
      : `${count} ${isPartlyAnswered ? 'more ' : ''}${resourceType} records may be ${Option.getOrElse(whom, () => `one ${entityNounOf(resourceType)}`)}.`,
    ...Option.toArray(whyTicked),
  ].join(' ')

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
const noneTickedAsNotClearText = (resourceType: string): string =>
  `None starts ticked: nothing shows which are the same ${entityNounOf(resourceType)}.`

/**
 * Said in place of why none starts ticked when `goingToExisting` of the
 * records listed go to an existing record, which the others can be put with:
 * "One of these already goes to an existing record. Tick any others that are
 * the same person to put them there too."
 */
const tickToUseExistingText = (goingToExisting: number, resourceType: string): string =>
  `${goingToExisting === 1 ? 'One of these already goes' : 'Some of these already go'} to an existing record. Tick any others that are the same ${entityNounOf(resourceType)} to put them there too.`

/** What a page calls an identifier two records share: a health card's by its name, any other an identifier. */
type SharedIdentifierName = 'health card number' | 'identifier'

/** What two people's records say that cannot both be true of one person. */
type WhatDiffers = 'name' | 'birth date' | 'name and birth date'

/** What two records are a match on, for {@link whyListedText}. */
interface WhyListed {
  readonly resourceType: string
  /** The identifier they share; `None` when they share none. */
  readonly sharedIdentifier: Option.Option<SharedIdentifierName>
  /** What their names agree on; `None` when they agree on nothing. */
  readonly nameAgreement: Option.Option<HumanNameAgreement.Type>
  /** What says they are different people, though they share the identifier; `None` when nothing does. */
  readonly whatDiffers: Option.Option<WhatDiffers>
  /** The other record, named when the card lists more than the two. */
  readonly otherRecord: Option.Option<string>
}

/** How what two records have in common is listed: "identifier, name and birth date". */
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
  sharedIdentifier,
  nameAgreement,
  whatDiffers,
  otherRecord,
}: WhyListed): string => {
  const inCommon = [
    ...Option.toArray(sharedIdentifier),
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

/** Two records that share an identifier and are evidently two people's, each as a sentence names it. */
interface SharedIdentifierOfTwoText {
  readonly record: string
  readonly otherRecord: string
  readonly sharedIdentifier: SharedIdentifierName
  readonly whatDiffers: WhatDiffers
}

/** {@link WhatDiffers} of two, in the plural. */
const DIFFERENT_BETWEEN_TWO: { readonly [Differs in WhatDiffers]: string } = {
  name: 'different names',
  'birth date': 'different birth dates',
  'name and birth date': 'different names and birth dates',
}

/** What the warning of {@link sharedIdentifierWarning} is made of. */
interface SharedIdentifierWarningText {
  readonly pairs: Arr.NonEmptyReadonlyArray<SharedIdentifierOfTwoText>
  /** Whether every record of the card is answered, so none is left to combine. */
  readonly isAnswered: boolean
}

/**
 * The warning that records share an identifier though they are evidently two
 * people's, a sentence for each two, then what it can mean and what to do.
 * The identifier's value is never in it. "Tyra Banks from lab.pdf and Nadia
 * Banks from clinic.har have the same health card number, but different
 * names. One file may have the wrong health card number. Check before you
 * combine or import them." Once every record is answered: "Check before you
 * import them."
 */
const sharedIdentifierWarning = ({ pairs, isAnswered }: SharedIdentifierWarningText): string => {
  const [{ sharedIdentifier }] = pairs
  const isOneKind = pairs.every((pair) => pair.sharedIdentifier === sharedIdentifier)
  return [
    ...pairs.map(
      ({ record, otherRecord, sharedIdentifier: shared, whatDiffers }) =>
        `${record} and ${otherRecord} have the same ${shared}, but ${DIFFERENT_BETWEEN_TWO[whatDiffers]}.`
    ),
    `One file may have the wrong ${isOneKind ? sharedIdentifier : 'identifier'}.`,
    isAnswered ? 'Check before you import them.' : 'Check before you combine or import them.',
  ].join(' ')
}

/** Said of a record of the card that also has a card of its own, for existing records it may be, while nothing is decided for it there. */
const ALSO_ASKED_ON_ITS_OWN_LINE = 'May also match an existing record: it has its own card below'

/** Said of a record of the card that goes to an existing record, and so cannot be ticked. */
const CANNOT_BE_TICKED_LINE = "Can't be ticked: an existing record has its identifier"

/** Said of a record of the card decided on its own card, beside where it goes, and so cannot be ticked. */
const DECIDED_ON_ITS_OWN_CARD_LINE =
  "Can't be ticked: it is decided on its own card below, where you can change it"

/** Said of a record of the card combined into a record outside the question, beside where it goes, and so cannot be ticked. */
const DECIDED_WITH_RECORD_COMBINED_INTO_LINE =
  "Can't be ticked: it is decided on the card of the record it is combined into, where you can change it"

/** What becomes of the records left unticked, for {@link leftUntickedLine}. */
interface LeftUntickedText {
  readonly resourceType: string
  /** How many of those waiting for the answer may still be one person, and are asked about once this is answered. */
  readonly askedAboutNext: number
  /** Those still to decide on a card of their own, each as its line names it. */
  readonly leftToOwnCard: readonly string[]
}

/**
 * Over the card's buttons: what becomes of the records left unticked. Those
 * waiting for the answer are saved as new, apart from `askedAboutNext` of
 * them, which may still be one person and are asked about once this is
 * answered, and apart from those still to decide on a card of their own.
 * "Records left unticked are saved as new, apart from clinic.har, which you
 * decide on its own card below."
 */
const leftUntickedLine = ({
  resourceType,
  askedAboutNext,
  leftToOwnCard,
}: LeftUntickedText): string => {
  const apartFrom = [
    ...(askedAboutNext === 0
      ? []
      : [
          `${askedAboutNext} that may be the same ${entityNounOf(resourceType)}, which you are asked about next`,
        ]),
    ...(leftToOwnCard.length === 0
      ? []
      : [
          `${recordList.format(leftToOwnCard)}, which you decide on ${leftToOwnCard.length === 1 ? 'its own card' : 'their own cards'} below`,
        ]),
  ]
  return apartFrom.length === 0
    ? 'Records left unticked are saved as new.'
    : // Each part ends in a clause of its own, so a comma closes it before the next.
      `Records left unticked are saved as new, apart from ${apartFrom.join(', and ')}.`
}

/**
 * Once the card is answered, what it says of the records linked to no one by
 * the answer: each names its person only by an identifier that several of
 * the card's records have, and those are not all one record. The
 * identifier's value is never in it. "2 records aren't linked to any person.
 * Their files name the person only by an identifier that more than one of
 * these records has. They are linked once every record with that identifier
 * is combined into one, or goes into one existing record."
 */
const leftUnlinkedText = (count: number, resourceType: string): string => {
  const noun = entityNounOf(resourceType)
  const linkedOnce =
    'once every record with that identifier is combined into one, or goes into one existing record.'
  return count === 1
    ? `1 record isn't linked to any ${noun}. Its file names the ${noun} only by an identifier that more than one of these records has. It is linked ${linkedOnce}`
    : `${count} records aren't linked to any ${noun}. Their files name the ${noun} only by an identifier that more than one of these records has. They are linked ${linkedOnce}`
}

/** The button that saves each record of the card as a new record. */
const KEEP_SEPARATE_LABEL = 'Keep separate'

/** The button that puts the ticked records into an existing record one of the card's records may be: "Use the existing record Tyra Banks". */
const existingRecordToUseLabel = (existingRecord: string): string =>
  `Use the existing record ${existingRecord}`

/** Existing records named as one of them: "Tyra Banks or T Banks". */
const existingRecordChoices = new Intl.ListFormat('en', { style: 'long', type: 'disjunction' })

/**
 * Over the buttons of the step that checks the combined record, when the
 * card opened it: the combined record is saved as new, and so is none of
 * `existingRecordsOffered`, the existing records the card offered, each
 * named as its button names it. "This is saved as a new record, not as
 * Tyra Banks, already on the server."
 */
const savedAsNewNotAsText = (existingRecordsOffered: readonly string[]): string =>
  existingRecordsOffered.length === 0
    ? 'This is saved as a new record.'
    : `This is saved as a new record, not as ${existingRecordChoices.format(existingRecordsOffered)}, already on the server.`

/**
 * Over the buttons of the step that checks the combined record, when the
 * card opened it and a record combined into one of the ticked ones by hand
 * may be a server record the card did not offer: the combined record is
 * none of `existingRecordsOffered`, each named as its button names it, and
 * which server record it is, if any, is decided on its own card. "This is
 * not Tyra Banks, already on the server, but a record combined into it may
 * be another: it needs a decision on its own card."
 */
const leftToDecideNotAsText = (existingRecordsOffered: readonly string[]): string =>
  existingRecordsOffered.length === 0
    ? 'A record combined into it may already be on the server: it needs a decision on its own card.'
    : `This is not ${existingRecordChoices.format(existingRecordsOffered)}, already on the server, but a record combined into it may be another: it needs a decision on its own card.`

/** The records an answer into an existing record is refused for, each as a sentence names it. */
interface AnswerRefusedNames {
  /** The record the refusal names. */
  readonly record: string
  /** The existing record the ticked records would go into, as its button names it. */
  readonly existingRecord: string
}

/**
 * Over the card's buttons, when the ticked records cannot go into an
 * existing record it offers: why, and what to do. "Tyra Banks is the
 * server's record of T Banks from lab.pdf, which this import also brings, so
 * the ticked records can't go into it. To put them there, choose the files
 * again."
 */
const answerRefusedText = (
  refusal: CombineRefusal,
  { record, existingRecord }: AnswerRefusedNames
): string =>
  CombineRefusal.$match(refusal, {
    ExistingRecordTakenByAnother: () =>
      `${existingRecord} is the server's record of ${record}, which this import also brings, so the ticked records can't go into it. To put them there, choose the files again.`,
    GoesToExistingRecord: () =>
      `${record} goes to another existing record by its identifier, so it can't go into ${existingRecord}. Untick it.`,
    RecordIsNotTerminal: () =>
      `${record} is combined into another record, so it can't go into ${existingRecord} on its own. Untick it.`,
    UndefinedForConstituents: () => `${record} can't go into ${existingRecord}. Untick it.`,
  })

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
    SavedAsNew: () => `${records} ${isOne ? 'is' : 'are'} saved as new.`,
    IntoServerRecord: ({ serverRecordTitle }) =>
      `${records} ${isOne ? 'goes' : 'go'} into the existing record ${serverRecordTitle}.`,
    NotAdded: () => `${records} ${isOne ? 'is' : 'are'} not added.`,
    NotDecided: () => `${records} ${isOne ? 'needs' : 'need'} a decision below.`,
  })
}

/**
 * The answer in words, once the records of the card are decided, a sentence
 * for each place they go. "3 records are combined into one, which is saved
 * as new. 1 record is saved as new." When none is combined and each is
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
  ALSO_ASKED_ON_ITS_OWN_LINE,
  answeredTitle,
  answerRefusedText,
  answerText,
  CANNOT_BE_TICKED_LINE,
  CHANGE_ANSWER_LABEL,
  DECIDED_ON_ITS_OWN_CARD_LINE,
  DECIDED_WITH_RECORD_COMBINED_INTO_LINE,
  differsFromText,
  existingRecordToUseLabel,
  KEEP_SEPARATE_LABEL,
  leftToDecideNotAsText,
  leftUnlinkedText,
  leftUntickedLine,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsNotClearText,
  noneTickedAsSeveralText,
  noneTickedAsTwoDifferText,
  recordsAskedAboutLine,
  samePersonQuestionTitle,
  savedAsNewNotAsText,
  sharedIdentifierWarning,
  STILL_TO_ANSWER_HEADING,
  tickToUseExistingText,
  WhoTheyAre,
  whyListedText,
}
export type {
  AnswerRefusedNames,
  DecidedTogetherText,
  LeftUntickedText,
  RecordsAskedAboutText,
  SharedIdentifierName,
  SharedIdentifierOfTwoText,
  SharedIdentifierWarningText,
  WhatDiffers,
  WhyListed,
}
