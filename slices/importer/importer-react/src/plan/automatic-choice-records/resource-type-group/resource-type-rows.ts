/**
 * Resource type rows: the rows of one FHIR resource type in a section of
 * the automatic-choice records, the listed ones in the order a reviewer
 * reads them, the ones the same as existing records folded away, and how
 * many listed rows each page of them shows.
 *
 * @packageDocumentation
 */
import {
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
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

/** How many listed rows show before the first "Show more". */
const FIRST_PAGE_SIZE = 6

/** How many more listed rows each "Show more" shows. */
const PAGE_SIZE = 20

/**
 * Whether a row is the same as an existing record: suggested for one
 * identifier match, no differences from the record it merges into, linked
 * to it, and not changed by the reviewer. A record the reviewer edited is
 * counted an update, not linked, so it is not one.
 */
const isSameAsExisting = (row: Row): boolean =>
  AutomaticChoiceRecordRows.reasonOf(row)._tag === 'OneIdentifierMatch' &&
  row.suggestedDifferences.length === 0 &&
  row.label === 'LinkToExisting' &&
  !AutomaticChoiceRecordRows.isChanged(row)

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
  AutomaticChoiceRecordRows.isChanged(row) || AutomaticChoiceRecordRows.isEdited(row)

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
const keysOf = (rows: Type): readonly RecordKey.Type[] =>
  everyRowOf(rows).map(({ entry }) => RecordKeyed.keyOf(entry))

/** The plan entry of every record of `rows`, folded ones included. */
const entriesOf = (rows: Type): readonly PlanEntry.Type[] =>
  everyRowOf(rows).map(({ entry }) => entry)

/** The listed rows a page shows, and how many more the next "Show more" adds; 0 when none is left. */
interface ListedPage {
  readonly shownRows: readonly Row[]
  readonly moreCount: number
}

/** The first `shownCount` of the listed rows of `rows`, and how many more the next page adds ({@link PAGE_SIZE} at most). */
const listedPageOf = (rows: Type, shownCount: number): ListedPage => ({
  shownRows: rows.listed.slice(0, shownCount),
  moreCount: Math.min(PAGE_SIZE, Math.max(0, rows.listed.length - shownCount)),
})

export {
  entriesOf,
  everyRowOf,
  FIRST_PAGE_SIZE,
  fromRows,
  keysOf,
  listedPageOf,
  PAGE_SIZE,
  recordCountOf,
}
export type { ListedPage, Type }
