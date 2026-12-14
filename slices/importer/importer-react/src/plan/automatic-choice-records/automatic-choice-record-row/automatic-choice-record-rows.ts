/**
 * Automatic-choice record rows: each record of an import plan whose choice the
 * suggestion made, as its row shows it.
 *
 * @packageDocumentation
 */
import {
  type BatchAsRead,
  RecordReviewed,
  RecordKeyed,
  IncomingResource,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  type RecordReview,
  recordReviewOf,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Data } from 'effect'

import { personReasonLine, recordReasonLine } from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RecordText from '../../wording/record-text.ts'
import * as RowText from '../../wording/row-text.ts'

/**
 * What the review says of a record decided automatically
 * (`recordReviewOf`): its entry suggested for a reason a row shows, and its
 * label, which is never `Open`.
 */
type DecidedRecordReview = RecordReview & {
  readonly entry: ReasonTag.DecidedEntry
  readonly label: RowLabel
}

/**
 * One record decided automatically, as its row shows it: what the review
 * says of it, each of its possible merges titled, and the row's own text.
 *
 * @remarks
 * `reason` and `suggestedDifferences` are the suggestion's, whatever the
 * reviewer chose since. The suggestion's reason is read off the entry
 * (`reasonOf`), not held beside it.
 *
 * A row is a `Data` value: it is `Equal.equals` to another when each of its
 * parts is, its entry and its differences the same objects, its text the
 * same, and its possible merges equal. It holds only what its row shows, not
 * the record's resolution, so a choice that resolves a record again but
 * changes nothing its row shows gives an equal row.
 */
interface Row extends Omit<DecidedRecordReview, 'possibleMerges'> {
  /** The name the row lists the record under (`RowText.rowTitleOf`). */
  readonly title: string
  readonly detail: RowText.RowDetail
  /** Its last line: its reason tag, and, for a person, its file and how many records reference it ({@link reasonLineOf}). */
  readonly reasonLine: string
  /** The existing records it could merge into, each with the title its option names it by. */
  readonly possibleMerges: readonly RowPossibleMerge[]
}

/** How the plan counts a record decided automatically: any label but `Open`. */
type RowLabel = Exclude<PlanResolution.Label, 'Open'>

/** An existing record a row's record could merge into, and its title (`RowText.existingRecordTitleOf`), as a `Data` value. */
interface RowPossibleMerge {
  readonly possibleMerge: PossibleMerge
  readonly title: string
}

/** Why the record a row shows was suggested what it was: its entry's suggestion's reason. */
const reasonOf = (row: Pick<Row, 'entry'>): ReasonTag.DecidedReason => row.entry.suggestion.reason

/** Whether the reviewer chose something other than the row's suggestion (`RecordReviewed.isChanged`). */
const isChanged = (row: Pick<Row, 'entry'>): boolean => RecordReviewed.isChanged(row.entry)

/** Whether the reviewer edited the record a row shows (`RecordReviewed.isEdited`). */
const isEdited = (row: Pick<Row, 'entry'>): boolean => RecordReviewed.isEdited(row.entry)

/** The resource type of the record a row shows. */
const resourceTypeOf = (row: Pick<Row, 'entry'>): string =>
  IncomingResource.resourceTypeOf(row.entry)

/** The types of the people, in the order the people's section lists them. */
const PEOPLE_TYPES: readonly string[] = ['Patient', 'Practitioner']

/** Whether a row shows a Patient or a Practitioner: the people's section lists it. */
const isPerson = (row: Pick<Row, 'entry'>): boolean => PEOPLE_TYPES.includes(resourceTypeOf(row))

/**
 * The last line of `decided`'s row: its reason tag (`ReasonTag.reasonTagOf`),
 * for a person also its file in `batch` and how many records reference it,
 * then whether it is not needed.
 */
const reasonLineOf = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  decided: DecidedRecordReview
): string => {
  const tag = ReasonTag.reasonTagOf(reasonOf(decided), decided.suggestedDifferences, decided.label)
  const isUnneeded = decided.label === 'Unneeded'
  return isPerson(decided)
    ? personReasonLine({
        fileTitle: RecordText.fileTitleOf(batch, decided.entry.record),
        tag,
        referrers: decided.referrers,
        isUnneeded,
      })
    : recordReasonLine({ tag, isUnneeded })
}

/** What the rows are read from: a review's file sets, plan, resolution and possible merges, and when it was read. */
type ReviewedRecords = Pick<
  Review,
  'fileSets' | 'plan' | 'resolution' | 'possibleMerges' | 'readAt'
>

/**
 * `label` as a row's.
 *
 * @throws When it is `Open`, a defect: a record decided automatically is
 *   suggested a choice for each of its reasons.
 */
const rowLabelOf = (label: PlanResolution.Label): RowLabel => {
  if (label === 'Open') throw new Error('A record decided automatically has no choice')
  return label
}

/** A record of the resolution decided automatically: its entry is suggested for a reason a row shows. */
type DecidedRecord = PlanResolution.ResolvedRecord & { readonly entry: ReasonTag.DecidedEntry }

/** Whether `resolved` was decided automatically, so it has a row (`ReasonTag.isDecidedEntry`). */
const isDecidedRecord = (resolved: PlanResolution.ResolvedRecord): resolved is DecidedRecord =>
  ReasonTag.isDecidedEntry(resolved.entry)

/**
 * The row of `decided`, a record of `review` decided automatically: what
 * `review` says of it (`recordReviewOf`), titled as `referencedRecords`
 * titles it, each existing record it could merge into titled once.
 */
const rowFromResolved = (
  review: ReviewedRecords,
  referencedRecords: RowText.ReferencedRecords,
  decided: DecidedRecord
): Row => {
  const decidedReview: DecidedRecordReview = {
    ...recordReviewOf(review, decided),
    entry: decided.entry,
    label: rowLabelOf(decided.label),
  }
  const key = RecordKeyed.keyOf(decided)
  return Data.struct({
    ...decidedReview,
    title: RowText.titleOf(referencedRecords, key),
    detail: RowText.detailOf(review.readAt, referencedRecords, decided),
    reasonLine: reasonLineOf(review, decidedReview),
    possibleMerges: Data.array(
      decidedReview.possibleMerges.map((possibleMerge) =>
        Data.struct({
          possibleMerge,
          title: RowText.existingRecordTitleOf(review.readAt, possibleMerge.existing),
        })
      )
    ),
  })
}

export {
  isChanged,
  isDecidedRecord,
  isEdited,
  isPerson,
  PEOPLE_TYPES,
  reasonOf,
  resourceTypeOf,
  rowFromResolved,
}
export type { DecidedRecord, ReviewedRecords, Row, RowLabel }
