/**
 * Why listed: what a same-person question's card says of why its records are
 * listed, why some start ticked or none, and what a record is at odds with.
 *
 * @packageDocumentation
 */
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ImportPlan,
  IncomingResource,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Match, Option } from 'effect'

import {
  differsFromText,
  LIKELY_ONES_TICKED_TEXT,
  noneTickedAsNotClearText,
  noneTickedAsSeveralText,
  noneTickedAsTwoDifferText,
  tickToUseExistingText,
  whyListedText,
} from '../../wording/same-person-question-text.ts'
import {
  type Question,
  type RecordAskedAbout,
  type RecordsOnCard,
  recordUnder,
  type ReviewOfQuestion,
} from '../who-is-asked-about.ts'
import { namedInCard } from './names-on-card.ts'
import {
  sharedIdentifierNameOf,
  whatDiffersBetweenRecords,
  whatDiffersOfTwoAtOdds,
} from './two-records-compared.ts'

/** The match that says why `record` is listed: its best with another of `listed`, else its best of all. */
const bestMatchAmong = (
  listed: readonly RecordAskedAbout[],
  record: RecordAskedAbout
): RecordAskedAbout['matches'][number] =>
  record.matches.find(({ incomingRecord }) => Option.isSome(recordUnder(listed, incomingRecord))) ??
  record.matches[0]

/**
 * Why some of `askedAbout` start ticked, or none, by who they are presumed to
 * be (`SamePersonQuestion.presumptionOf`), as they are ticked
 * (`SamePersonQuestion.tickedAtFirstOf`). When no two are presumed one and
 * records of `listed` not asked about go to an existing record, by an
 * identifier or as decided on their own cards, what ticking another does.
 * `None` for one record asked about and no existing record to put it with:
 * there is nothing to say of its tick.
 */
const whyTickedOf = (
  review: ReviewOfQuestion,
  { records }: Question,
  { askedAbout, listed }: Pick<RecordsOnCard, 'askedAbout' | 'listed'>
): Option.Option<string> => {
  const resourceType = IncomingResource.resourceTypeOf(records[0].entry)
  const goingToExisting = listed.filter(
    (record) =>
      !askedAbout.includes(record) &&
      Option.isSome(
        Option.flatMap(
          ImportPlan.terminalChoiceOf(review.plan, record.entry),
          RecordChoice.existingRecordOf
        )
      )
  ).length
  return Match.value(SamePersonQuestion.presumptionOf(askedAbout)).pipe(
    Match.tagsExhaustive({
      OnePerson: () => Option.some(LIKELY_ONES_TICKED_TEXT),
      OnePersonButAtOdds: ({ atOdds: { record, other } }) =>
        Option.some(
          noneTickedAsTwoDifferText({
            record: namedInCard(review, listed, record),
            otherRecord: namedInCard(review, listed, other),
            whatDiffers: whatDiffersOfTwoAtOdds(record, other),
          })
        ),
      SeveralPeople: ({ groups }) =>
        Option.some(noneTickedAsSeveralText(groups.length, resourceType)),
      NoTwoTheSame: () =>
        goingToExisting > 0
          ? Option.some(tickToUseExistingText(goingToExisting, resourceType))
          : Option.some(noneTickedAsNotClearText(resourceType)).pipe(
              Option.filter(() => askedAbout.length > 1)
            ),
    })
  )
}

/** What the best match of `record` says of why it is listed (`whyListedText`). The other record of the match is named, but when the card lists the two alone. */
const whyListedOf = (
  review: ReviewOfQuestion,
  question: Question,
  listed: readonly RecordAskedAbout[],
  record: RecordAskedAbout
): string => {
  const bestMatch = bestMatchAmong(listed, record)
  const otherRecord = recordUnder(question.records, bestMatch.incomingRecord)
  const nameAgreement = MatchBasis.$match(bestMatch.basis, {
    ByIdentifier: (basis) => basis.nameAgreement,
    ByNameOnly: (basis) => Option.some(basis.nameAgreement),
  })
  return whyListedText({
    resourceType: IncomingResource.resourceTypeOf(record.entry),
    sharedIdentifier: MatchBasis.$is('ByIdentifier')(bestMatch.basis)
      ? Option.flatMap(otherRecord, (other) =>
          sharedIdentifierNameOf(
            IncomingResource.resourceOf(record.entry),
            IncomingResource.resourceOf(other.entry)
          )
        )
      : Option.none(),
    nameAgreement,
    whatDiffers: Option.flatMap(MatchBasis.evidenceOfDifferentEntitiesOf(bestMatch.basis), () =>
      Option.flatMap(otherRecord, (other) => whatDiffersBetweenRecords(record, other))
    ),
    otherRecord: otherRecord.pipe(
      Option.filter((other) => listed.length !== 2 || !listed.includes(other)),
      Option.map((other) => namedInCard(review, question.records, other))
    ),
  })
}

/**
 * What a record of `listed` not ticked at first says of those it cannot be
 * one person with (`differsFromText`), a line for each thing that differs:
 * of the ones ticked at first, or, when none is, of every other. None for a
 * record ticked at first, nor of the record its best match already says so
 * of.
 */
const differencesOf = (
  review: ReviewOfQuestion,
  listed: readonly RecordAskedAbout[],
  tickedAtFirst: readonly RecordKey.Type[],
  record: RecordAskedAbout
): readonly string[] => {
  const isTickedAtFirst = ({ entry }: RecordAskedAbout): boolean =>
    tickedAtFirst.some((key) => RecordKeyed.sameKey(entry, key))
  if (isTickedAtFirst(record)) return []
  const { incomingRecord: bestMatchKey } = bestMatchAmong(listed, record)
  const comparedWith = listed.filter(
    (other) =>
      other !== record &&
      !RecordKeyed.sameKey(other.entry, bestMatchKey) &&
      (tickedAtFirst.length === 0 || isTickedAtFirst(other))
  )
  const differing = Arr.filterMap(comparedWith, (other) =>
    Option.map(whatDiffersBetweenRecords(record, other), (whatDiffers) => ({
      whatDiffers,
      named: namedInCard(review, listed, other),
    }))
  )
  return groupInOrder(differing, ({ whatDiffers }) => whatDiffers).map(({ key, items }) =>
    differsFromText(
      key,
      Arr.map(items, ({ named }) => named)
    )
  )
}

export { differencesOf, whyListedOf, whyTickedOf }
