/**
 * Resource type group content: what a group of rows of one FHIR resource
 * type shows, read off the group, its section, how many rows it shows and
 * whether its fold is open, and how it pages its listed rows.
 *
 * @packageDocumentation
 */
import type { PlanEntry, RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { Data, Option } from 'effect'

import {
  createAllLabel,
  HIDE_LABEL,
  personReasonLine,
  recordGroupHeading,
  recordGroupLine,
  recordReasonLine,
  sameAsExistingLine,
  setEveryLabel,
  SHOW_LABEL,
  showMoreLabel,
} from '../../wording/plan-text.ts'
import * as ReasonTag from '../../wording/reason-tag.ts'
import * as RecordText from '../../wording/record-text.ts'
import * as AutomaticChoiceRecordRows from '../automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceRecordsContent from '../automatic-choice-records-content.ts'

type Row = AutomaticChoiceRecordRows.Row
type Group = AutomaticChoiceRecordsContent.Group
type SectionTag = AutomaticChoiceRecordsContent.Section['_tag']

/** How many listed rows a group shows before its first "Show more". */
const FIRST_PAGE_SIZE = 6

/** How many more listed rows each "Show more" shows. */
const PAGE_SIZE = 20

/** The key of every record of `group`, folded ones included: what its menu acts on. */
const keysOf = (group: Group): readonly RecordKey.Type[] =>
  AutomaticChoiceRecordsContent.rowsOfGroup(group).map(
    (row) => AutomaticChoiceRecordRows.entryOf(row).record.key
  )

/** The plan entries of a group's records, listed and folded. */
const entriesOf = (group: Group): readonly PlanEntry.Type[] =>
  AutomaticChoiceRecordsContent.rowsOfGroup(group).map(AutomaticChoiceRecordRows.entryOf)

/**
 * A row's last line in a section `sectionTag` names: its reason tag
 * (`ReasonTag.reasonTagOf`), for a person also its file and how many records
 * reference it, then whether it is not needed.
 */
const reasonLineOf = (sectionTag: SectionTag, row: Row): string => {
  const tag = ReasonTag.reasonTagOf(
    AutomaticChoiceRecordRows.reasonOf(row),
    row.suggestedDifferences,
    row.label
  )
  const isUnneeded = row.label === 'Unneeded'
  return sectionTag === 'People'
    ? personReasonLine({
        fileTitle: RecordText.fileTitleOf(AutomaticChoiceRecordRows.entryOf(row).record),
        tag,
        referrers: row.referrers,
        isUnneeded,
      })
    : recordReasonLine({ tag, isUnneeded })
}

/** The listed rows a group shows, and how many more its next "Show more" adds; 0 when none is left. */
interface ListedPage {
  readonly rows: readonly Row[]
  readonly more: number
}

/** The first `shown` of `group`'s listed rows, and how many more the next page adds ({@link PAGE_SIZE} at most). */
const listedPageOf = (group: Group, shown: number): ListedPage => ({
  rows: group.listed.slice(0, shown),
  more: Math.min(PAGE_SIZE, Math.max(0, group.listed.length - shown)),
})

/**
 * One item of the group's list, in order: a row with its reason line
 * (`Row`), "Show N more" (`ShowMore`), or the line that shows and hides the
 * rows the same as existing ones (`Fold`).
 */
type ListItem = Data.TaggedEnum<{
  Row: { readonly row: Row; readonly reasonLine: string }
  ShowMore: { readonly label: string }
  Fold: {
    readonly line: string
    /** "Show" while the fold is closed, "Hide" while it is open. */
    readonly action: string
    readonly isExpanded: boolean
  }
}>

const ListItem = Data.taggedEnum<ListItem>()

/** The labels of a file set's group's menu, which sets every record of the group at once. */
interface MenuLabels {
  readonly label: string
  /** "Create all 3". */
  readonly createAll: string
}

/** Every part of a group. */
interface Type {
  /** Its type, counting every row. */
  readonly heading: string
  /** Its status line (`recordGroupLine`). */
  readonly line: string
  /** `None` outside a file set's section. */
  readonly menu: Option.Option<MenuLabels>
  /** The listed rows shown, "Show more" while more are left, the fold line while any row is folded, then the folded rows while it is open. */
  readonly items: readonly ListItem[]
}

/** How {@link of} reads a group: the group, the section it is in, how many listed rows it shows and whether its fold is open. */
interface GroupShown {
  readonly group: Group
  readonly sectionTag: SectionTag
  readonly shown: number
  readonly isUnfolded: boolean
}

/**
 * The parts of `group`, showing its first `shown` listed rows, its folded
 * rows while `isUnfolded`.
 */
const of = ({ group, sectionTag, shown, isUnfolded }: GroupShown): Type => {
  const keyCount = keysOf(group).length
  const page = listedPageOf(group, shown)
  const rowItemOf = (row: Row): ListItem =>
    ListItem.Row({ row, reasonLine: reasonLineOf(sectionTag, row) })
  return {
    heading: recordGroupHeading(group.resourceType, keyCount),
    line: recordGroupLine(group.counts),
    menu: Option.liftPredicate(
      { label: setEveryLabel(group.resourceType), createAll: createAllLabel(keyCount) },
      () => sectionTag === 'FileSet'
    ),
    items: [
      ...page.rows.map(rowItemOf),
      ...Option.toArray(
        Option.liftPredicate(
          ListItem.ShowMore({ label: showMoreLabel(page.more) }),
          () => page.more > 0
        )
      ),
      ...Option.toArray(
        Option.liftPredicate(
          ListItem.Fold({
            line: sameAsExistingLine(group.folded.length),
            action: isUnfolded ? HIDE_LABEL : SHOW_LABEL,
            isExpanded: isUnfolded,
          }),
          () => group.folded.length > 0
        )
      ),
      ...(isUnfolded ? group.folded.map(rowItemOf) : []),
    ],
  }
}

export { entriesOf, FIRST_PAGE_SIZE, keysOf, listedPageOf, of, PAGE_SIZE, reasonLineOf }
export type { ListItem, Type }
