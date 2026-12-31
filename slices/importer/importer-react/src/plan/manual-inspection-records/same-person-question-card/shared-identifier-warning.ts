/**
 * Shared-identifier warning: the records of a same-person question that
 * share an identifier though they are evidently two people's, as the card's
 * warning names them.
 *
 * @packageDocumentation
 */
import { MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import {
  ImportPlan,
  IncomingResource,
  type PlanEntry,
} from '@wildflowerhealthio/importer-core/domain'
import { Array as Arr, Option } from 'effect'

import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import type { SharedIdentifierOfTwoText } from '../../wording/same-person-question-text.ts'
import {
  type Question,
  type RecordAskedAbout,
  recordUnder,
  type ReviewOfQuestion,
} from '../who-is-asked-about.ts'
import { sharedIdentifierNameOf, whatDiffersOfTwoAtOdds } from './two-records-compared.ts'

/** Whether the records of `first` and `second` go into one record, new or existing: the reviewer said they are one. */
const goIntoOneRecord = (
  { plan }: ReviewOfQuestion,
  first: PlanEntry.Type,
  second: PlanEntry.Type
): boolean =>
  Option.exists(ImportPlan.idIfAdded(plan, first), (idOfFirst) =>
    Option.contains(ImportPlan.idIfAdded(plan, second), idOfFirst)
  )

/** Two records of a question that share an identifier and are evidently two people's. */
type SharedIdentifierOfTwo = readonly [RecordAskedAbout, RecordAskedAbout]

/**
 * Each two records of `question` whose match is by identifier with evidence
 * that they are different people, once, in the order they are listed: one of
 * them may carry the wrong identifier. Not two the reviewer has since put
 * together, whose answer it is that they are one.
 */
const sharedIdentifiersOfTwoPeople = (
  review: ReviewOfQuestion,
  { records }: Question
): readonly SharedIdentifierOfTwo[] =>
  records.flatMap((record, index) =>
    Arr.filterMap(
      record.matches.filter(({ basis }) =>
        Option.isSome(MatchBasis.evidenceOfDifferentEntitiesOf(basis))
      ),
      ({ incomingRecord }) =>
        recordUnder(records.slice(index + 1), incomingRecord).pipe(
          Option.filter((other) => !goIntoOneRecord(review, record.entry, other.entry)),
          Option.map((other) => [record, other] as const)
        )
    )
  )

/**
 * {@link SharedIdentifierOfTwo} as the warning says it
 * (`sharedIdentifierWarning`).
 *
 * @throws When the two share no identifier, a defect: their match is by one.
 */
const sharedIdentifierOfTwoTextOf = (
  review: ReviewOfQuestion,
  [record, other]: SharedIdentifierOfTwo
): SharedIdentifierOfTwoText => {
  const nameOf = ({ entry }: RecordAskedAbout): string =>
    CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
  return {
    record: nameOf(record),
    otherRecord: nameOf(other),
    sharedIdentifier: sharedIdentifierNameOf(
      IncomingResource.resourceOf(record.entry),
      IncomingResource.resourceOf(other.entry)
    ).pipe(Option.getOrThrowWith(() => new Error('A match by identifier shares one'))),
    whatDiffers: whatDiffersOfTwoAtOdds(record, other),
  }
}

export { sharedIdentifierOfTwoTextOf, sharedIdentifiersOfTwoPeople }
export type { SharedIdentifierOfTwo }
