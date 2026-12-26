/**
 * Automatic-choice record rows: each record of an import plan whose choice the
 * suggestion made, as its row shows it.
 *
 * @packageDocumentation
 */
import {
  type BatchAsRead,
  IncomingResource,
  FileSetMember,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  type RecordReview,
  recordReviewOf,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Data, Option } from 'effect'

import { personReasonLine, recordReasonLine, wasMergedIntoTag } from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RecordText from '../../wording/record-text.ts'
import * as RowText from '../../wording/row-text.ts'

/**
 * What of a record review (`recordReviewOf`) the row of a record decided
 * automatically holds: its entry, suggested for a reason a row shows; its
 * label, `Open` for one merged into an incoming record no longer saved as
 * new; and its referrers.
 * Its possible merges the row holds titled ({@link RowPossibleMerge}).
 */
interface DecidedRecordReview extends Pick<RecordReview, 'referrers'> {
  readonly entry: ReasonTag.DecidedEntry
  readonly label: PlanResolution.Label
}

/** A record a row's record could merge into, and its title (`RowText.titleOfRecordToMergeInto`), as a `Data` value. */
interface RowPossibleMerge {
  readonly possibleMerge: PossibleMerge
  readonly title: string
}

/** What a row is made of: every field of {@link Row}. */
interface RowParts extends DecidedRecordReview {
  /** The name the row lists the record under (`RowText.rowTitleOf`). */
  readonly title: string
  readonly detail: RowText.RowDetail
  /** Its last line: its reason tag, for a person its file and how many records reference it, and whether it is not needed ({@link reasonLineOf}). */
  readonly reasonLine: string
  /** The records it could merge into, each with the title its option names it by. */
  readonly possibleMerges: readonly RowPossibleMerge[]
}

/**
 * One record decided automatically, as its row shows it: what the review
 * says of it, each of its possible merges titled, and the row's own text.
 *
 * @remarks
 * Its reason, and what the suggested merge changes that the reason holds,
 * are the suggestion's, whatever the reviewer chose or edited since. The
 * suggestion's reason is read off the entry (`reasonOf`), not held beside
 * it.
 *
 * A class, so that it is record keyed (`RecordKeyed.Type`), holds its
 * record's file sets (`FileSetMember.Type`) and holds its
 * record as reviewed (`RecordReviewed.Type`), each by asking its entry, and
 * only {@link rowFromResolved} makes one.
 *
 * A row is a `Data` value: it is `Equal.equals` to another when each of its
 * parts is, its entry the same object, its text the
 * same, and its possible merges equal. It holds only what its row shows, not
 * the record's resolution, so a choice that resolves a record again but
 * changes nothing its row shows gives an equal row.
 */
class Row
  extends Data.Class<RowParts>
  implements RecordKeyed.Type, IncomingResource.Type, FileSetMember.Type, RecordReviewed.Type
{
  /** The key of the record the row shows. */
  [RecordKeyed.symbol](): RecordKey.Type {
    return RecordKeyed.keyOf(this.entry)
  }

  /** The incoming resource of the record the row shows. */
  [IncomingResource.symbol](): ReturnType<typeof IncomingResource.resourceOf> {
    return IncomingResource.resourceOf(this.entry)
  }

  /** The file sets the record the row shows is in. */
  [FileSetMember.symbol](): FileSetMember.Membership {
    return FileSetMember.membershipOf(this.entry)
  }

  /** What review made of the record the row shows. */
  [RecordReviewed.symbol](): RecordReviewed.Review {
    return RecordReviewed.reviewOf(this.entry)
  }
}

/**
 * The row with exactly these parts, taken as given: nothing here checks that
 * its text is what its entry gives. {@link rowFromResolved} decides it; a
 * test that needs a row no review gives builds it here.
 */
const rowFromParts = (parts: RowParts): Row => new Row(parts)

/** Why the record a row shows was suggested what it was: its entry's suggestion's reason. */
const reasonOf = (row: Pick<Row, 'entry'>): ReasonTag.DecidedAutomaticallyReason =>
  row.entry.suggestion.reason

/** The types of the people, in the order the people's section lists them. */
const PEOPLE_TYPES: readonly string[] = ['Patient', 'Practitioner']

/** Whether `row` shows a Patient or a Practitioner: the people's section lists it. */
const isPerson = (row: IncomingResource.Type): boolean =>
  PEOPLE_TYPES.includes(IncomingResource.resourceTypeOf(row))

/**
 * The last line of `decided`'s row: its reason tag (`ReasonTag.reasonTagOf`),
 * or, when the record it was merged into is no longer saved as new, that
 * (`mergedIntoTitle`, `wasMergedIntoTag`), since nothing is decided for it now,
 * for a person also its file in `batch` and how many records reference it,
 * then whether it is not needed, which for a person stands in place of the
 * count (`personReasonLine`).
 */
const reasonLineOf = (
  batch: Pick<BatchAsRead, 'fileSets'>,
  decided: DecidedRecordReview,
  mergedIntoTitle: Option.Option<string>
): string => {
  const tag = Option.match(mergedIntoTitle, {
    onNone: () => ReasonTag.reasonTagOf(reasonOf(decided)),
    onSome: wasMergedIntoTag,
  })
  const isUnneeded = decided.label === 'Unneeded'
  return isPerson(decided.entry)
    ? personReasonLine({
        fileTitle: RecordText.fileTitleOf(batch, decided.entry),
        tag,
        referrers: decided.referrers,
        isUnneeded,
      })
    : recordReasonLine({ tag, isUnneeded })
}

/** What the rows are read from: a review's file sets, plan, resolution, possible merges and incoming merges, and when it was read. */
type ReviewForRows = Pick<
  Review,
  'fileSets' | 'plan' | 'resolution' | 'possibleMerges' | 'incomingMerges' | 'readAt'
>

/** A record of the resolution decided automatically: its entry is suggested for a reason a row shows. */
type DecidedRecord = PlanResolution.ResolvedRecord & { readonly entry: ReasonTag.DecidedEntry }

/** Whether `resolved` was decided automatically, so it has a row (`ReasonTag.isDecidedEntry`). */
const isDecidedRecord = (resolved: PlanResolution.ResolvedRecord): resolved is DecidedRecord =>
  ReasonTag.isDecidedEntry(resolved.entry)

/**
 * The row of `decided`, a record of `review` decided automatically: what
 * `review` says of it (`recordReviewOf`), titled as `referencedRecords`
 * titles it, each record it could merge into titled once.
 */
const rowFromResolved = (
  review: ReviewForRows,
  referencedRecords: RowText.ReferencedRecords,
  decided: DecidedRecord
): Row => {
  const { label, referrers, possibleMerges, mergedIntoIfNotSavedAsNew } = recordReviewOf(
    review,
    decided
  )
  const decidedReview: DecidedRecordReview = {
    entry: decided.entry,
    label,
    referrers,
  }
  const key = RecordKeyed.keyOf(decided)
  return rowFromParts({
    ...decidedReview,
    title: RowText.titleOf(referencedRecords, key),
    detail: RowText.detailOf(review.readAt, referencedRecords, decided),
    reasonLine: reasonLineOf(
      review,
      decidedReview,
      Option.map(mergedIntoIfNotSavedAsNew, (mergedInto) =>
        RowText.titleOf(referencedRecords, RecordKeyed.keyOf(mergedInto))
      )
    ),
    possibleMerges: Data.array(
      possibleMerges.map((possibleMerge) =>
        Data.struct({
          possibleMerge,
          title: RowText.titleOfRecordToMergeInto(review.readAt, possibleMerge),
        })
      )
    ),
  })
}

export { isDecidedRecord, isPerson, PEOPLE_TYPES, reasonOf, rowFromParts, rowFromResolved }
export type { DecidedRecord, ReviewForRows, Row }
