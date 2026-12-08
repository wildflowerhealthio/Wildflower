/**
 * Automatic-choice record rows: each record of an import plan whose choice the
 * suggestion made, as its row shows it.
 *
 * @packageDocumentation
 */
import {
  type Difference,
  IncomingRecord,
  PlanEntry,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
  type Review,
  suggestedDifferencesOf,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, Option } from 'effect'

import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RowText from '../../wording/row-text.ts'

/**
 * One record decided automatically, as its row shows it.
 *
 * @remarks
 * `reason` and `suggestedDifferences` are the suggestion's, whatever the
 * reviewer chose since: `suggestedDifferences` is what merging into the
 * existing record the suggestion merges into would change, given the plan's
 * choices, and none when the suggestion merges into none.
 *
 * The suggestion's reason is read off the entry (`reasonOf`), not held
 * beside it.
 *
 * A row is a `Data` value: it is `Equal.equals` to another when each of its
 * parts is, its entry and its differences the same objects, its text the
 * same, and its possible merges equal. It holds only what its row shows, not
 * the record's resolution, so a choice that resolves a record again but
 * changes nothing its row shows gives an equal row.
 */
interface Row {
  /** The plan entry of the record, suggested for a reason a row shows. */
  readonly entry: ReasonTag.DecidedEntry
  /** How the plan counts it (its resolution's `label`), never `Open`: a record decided automatically always has a choice. */
  readonly label: RowLabel
  readonly suggestedDifferences: readonly Difference.Type[]
  /** The name the row lists the record under (`RowText.rowTitleOf`). */
  readonly title: string
  readonly detail: RowText.RowDetail
  /** How many records of the import reference it. */
  readonly referrers: number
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

/** The plan entry of the record a row shows. */
const entryOf = (row: Row): PlanEntry.Type => row.entry

/** Why the record a row shows was suggested what it was: its entry's suggestion's reason. */
const reasonOf = (row: Row): ReasonTag.DecidedReason => row.entry.suggestion.reason

/** Whether the reviewer chose something other than the row's suggestion (`PlanEntry.isChanged`). */
const isChanged = (row: Row): boolean => PlanEntry.isChanged(entryOf(row))

/** The resource type of the record a row shows. */
const resourceTypeOf = (row: Row): string => IncomingRecord.resourceTypeOf(entryOf(row).record)

/** What the rows are read from: a review's plan, resolution and possible merges, and when it was read. */
type ReviewedRecords = Pick<Review, 'plan' | 'resolution' | 'possibleMerges' | 'readAt'>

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

/**
 * Every record of `review` that needs no decision, as its row, in plan
 * order: each record titled as `referencedRecords` titles it, each existing
 * record titled once.
 */
const rowsOf = (
  review: ReviewedRecords,
  referencedRecords: RowText.ReferencedRecords
): readonly Row[] =>
  Arr.filterMap(review.resolution, (resolved) => {
    const { key } = resolved.entry.record
    return Option.map(
      Option.liftPredicate(resolved.entry, ReasonTag.isDecidedEntry),
      (entry): Row =>
        Data.struct({
          entry,
          label: rowLabelOf(resolved.label),
          suggestedDifferences: suggestedDifferencesOf(review.possibleMerges, entry),
          title: RowText.titleOf(referencedRecords, key),
          detail: RowText.detailOf(review.readAt, referencedRecords, resolved),
          referrers: RecordReferences.referrersOf(review.plan.recordReferences, key).length,
          possibleMerges: Data.array(
            possibleMergesOfRecord(review.possibleMerges, key).map((possibleMerge) =>
              Data.struct({
                possibleMerge,
                title: RowText.existingRecordTitleOf(review.readAt, possibleMerge.existing),
              })
            )
          ),
        })
    )
  })

export { entryOf, isChanged, reasonOf, resourceTypeOf, rowsOf }
export type { Row, RowLabel }
