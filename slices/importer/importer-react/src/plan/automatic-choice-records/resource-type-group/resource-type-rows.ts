/**
 * Resource type rows: the rows of one FHIR resource type in a section of
 * the automatic-choice records, the listed ones in the order a reviewer
 * reads them, the ones the same as existing records folded away, and how
 * many of each a page shows.
 *
 * @packageDocumentation
 */
import {
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Order } from 'effect'

import * as AutomaticChoiceRecordRows from '../automatic-choice-record-row/automatic-choice-record-rows.ts'

type Row = AutomaticChoiceRecordRows.Row

/**
 * The rows of one FHIR resource type in a section: the `listed` rows, in row
 * order ({@link rowOrder}), then the rows `folded` away as the same as
 * existing records ({@link isSameAsExisting}), in plan order.
 */
interface Type {
  readonly resourceType: string
  readonly listed: readonly Row[]
  readonly folded: readonly Row[]
  /** How many of its records carry each label, which its status line says. */
  readonly counts: PlanTotals.Counts
}

/** How a kind of row pages: how many show at first, and how many more each "Show more" adds. */
interface Paging {
  readonly firstPageSize: number
  readonly pageSize: number
}

/** How the listed rows page: 6, then 20 more per "Show more". */
const LISTED_PAGING: Paging = { firstPageSize: 6, pageSize: 20 }

/**
 * How the folded rows page once unfolded: 750 at a time, so unfolding a
 * group of thousands mounts one page of them, not every one.
 */
const FOLDED_PAGING: Paging = { firstPageSize: 750, pageSize: 750 }

/**
 * Whether a row is the same as an existing record: suggested for one
 * identifier match, no differences from the record it merges into, linked
 * to it, and not changed by the reviewer. A record the reviewer edited is
 * counted an update, not linked, so it is not one.
 */
const isSameAsExisting = (row: Row): boolean =>
  AutomaticChoiceRecordRows.reasonOf(row)._tag === 'OneIdentityMatch' &&
  row.suggestedDifferences.length === 0 &&
  row.label === 'LinkToExisting' &&
  !RecordReviewed.isChanged(row)

/** Where a label sorts among the listed rows: Update, Create, then not added or needed, then linked. */
const LABEL_RANK: { readonly [Label in AutomaticChoiceRecordRows.RowLabel]: number } = {
  Update: 1,
  Create: 2,
  DontAdd: 3,
  Unneeded: 3,
  LinkToExisting: 4,
}

/** Whether the reviewer changed a row's choice or edited its record: such a row sorts first. */
const isChangedOrEdited = (row: Row): boolean =>
  RecordReviewed.isChanged(row) || RecordReviewed.isEdited(row)

/**
 * The order of the listed rows: the rows the reviewer changed or edited
 * first, then by label ({@link LABEL_RANK}); a stable sort keeps plan order
 * among equals.
 */
const rowOrder: Order.Order<Row> = Order.combine(
  Order.mapInput(Order.reverse(Order.boolean), isChangedOrEdited),
  Order.mapInput(Order.number, (row: Row) => LABEL_RANK[row.label])
)

/** The rows of `resourceType` from `rows`, all of it, in plan order: listed in {@link rowOrder}, the same as existing folded. */
const fromRows = (resourceType: string, rows: readonly Row[]): Type => {
  const [listed, folded] = Arr.partition(rows, isSameAsExisting)
  return {
    resourceType,
    listed: Arr.sort(listed, rowOrder),
    folded,
    counts: PlanTotals.makeCounts((label) => rows.filter((row) => row.label === label).length, 0),
  }
}

/** Every row of `rows`, listed then folded. */
const everyRowOf = (rows: Type): readonly Row[] => [...rows.listed, ...rows.folded]

/** How many records `rows` holds, folded ones included. */
const recordCountOf = (rows: Type): number => rows.listed.length + rows.folded.length

/** The key of every record of `rows`, folded ones included: what setting every record acts on. */
const keysOf = (rows: Type): readonly RecordKey.Type[] => everyRowOf(rows).map(RecordKeyed.keyOf)

/** The plan entry of every record of `rows`, folded ones included. */
const entriesOf = (rows: Type): readonly PlanEntry.Type[] =>
  everyRowOf(rows).map(({ entry }) => entry)

/** The rows a page shows, and how many more the next "Show more" adds; 0 when none is left. */
interface Page {
  readonly shownRows: readonly Row[]
  readonly moreCount: number
}

/** The first `shownCount` of `rows`, and how many more the next page adds (`paging`'s page size at most). */
const pageOf = (paging: Paging, rows: readonly Row[], shownCount: number): Page => ({
  shownRows: rows.slice(0, shownCount),
  moreCount: Math.min(paging.pageSize, Math.max(0, rows.length - shownCount)),
})

export {
  entriesOf,
  everyRowOf,
  FOLDED_PAGING,
  fromRows,
  keysOf,
  LISTED_PAGING,
  pageOf,
  recordCountOf,
}
export type { Type }
