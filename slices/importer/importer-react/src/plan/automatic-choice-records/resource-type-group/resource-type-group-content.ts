/**
 * Record group content: what a group of rows of one FHIR resource type
 * shows, read off the group, its section, how many rows it shows and
 * whether its fold is open.
 *
 * @packageDocumentation
 */
import { Data, Option } from 'effect'

import * as PlanSections from '../../plan-sections.ts'
import {
  createAllLabel,
  HIDE_LABEL,
  recordGroupHeading,
  recordGroupLine,
  sameAsExistingLine,
  setEveryLabel,
  SHOW_LABEL,
  showMoreLabel,
} from '../../wording/plan-text.ts'

/**
 * One item of the group's list, in order: a row with its reason line
 * (`Row`), "Show N more" (`ShowMore`), or the line that shows and hides the
 * rows the same as existing ones (`Fold`).
 */
type ListItem = Data.TaggedEnum<{
  Row: { readonly row: PlanSections.Row; readonly reasonLine: string }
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
  readonly group: PlanSections.Group
  readonly sectionTag: PlanSections.Section['_tag']
  readonly shown: number
  readonly isUnfolded: boolean
}

/**
 * The parts of `group`, showing its first `shown` listed rows, its folded
 * rows while `isUnfolded`.
 */
const of = ({ group, sectionTag, shown, isUnfolded }: GroupShown): Type => {
  const keyCount = PlanSections.keysOf(group).length
  const page = PlanSections.listedPageOf(group, shown)
  const rowItemOf = (row: PlanSections.Row): ListItem =>
    ListItem.Row({ row, reasonLine: PlanSections.reasonLineOf(sectionTag, row) })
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

export { of }
export type { ListItem, MenuLabels, Type }
