/**
 * Automatic-choice records content: the records of an import plan whose choice
 * the suggestion made, as their part of the page lists them: the people
 * first, then one section per file set, each in groups by FHIR resource
 * type, with what the set's decode noted.
 *
 * @packageDocumentation
 */
import { FileSetOrigin, type FormatCopies } from '@wildflowerhealthio/importer-core/domain'
import { type FormatKind } from '@wildflowerhealthio/importer-core/formats'
import { PlanTotals, type Review } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, Number as Num, Option, Order } from 'effect'

import { formatRegistry } from '../../registry.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-row/automatic-choice-record-rows.ts'

type Row = AutomaticChoiceRecordRows.Row

/**
 * The rows of one FHIR resource type in a section: the `listed` rows, in row
 * order ({@link rowOrder}), then the rows `folded` away as the same as
 * existing records ({@link isSameAsExisting}), in plan order.
 */
interface Group {
  readonly resourceType: string
  readonly listed: readonly Row[]
  readonly folded: readonly Row[]
  /** How many of its records carry each label, which its status line says. */
  readonly counts: PlanTotals.Counts
}

/**
 * A section of Decided automatically: the `People` (Patient and
 * Practitioner, whichever file set brought them), or one file set
 * (`FileSet`, by its `origin`): the other records it brought, in groups by
 * type, and what its decode noted.
 */
type Section = Data.TaggedEnum<{
  People: { readonly groups: readonly Group[] }
  FileSet: {
    readonly origin: FileSetOrigin.Type
    /** The registered format that read it: `origin`'s. */
    readonly format: FormatKind
    readonly groups: readonly Group[]
    /** What its decode noted, in the order noted. */
    readonly notes: readonly string[]
    /** How many file sets of its format the import holds, its own included: its format's settings are each one's. */
    readonly formatFileSets: number
  }
}>

const Section = Data.taggedEnum<Section>()

/** The types the people's section holds, in the order it lists them. */
const PEOPLE_TYPES: readonly string[] = ['Patient', 'Practitioner']

/**
 * Whether a row is the same as an existing record: suggested for one
 * identifier match, no differences from the record it merges into, linked
 * to it, and not changed by the reviewer.
 */
const isSameAsExisting = (row: Row): boolean =>
  AutomaticChoiceRecordRows.reasonOf(row)._tag === 'OneIdentifierMatch' &&
  row.suggestedDifferences.length === 0 &&
  row.label === 'LinkToExisting' &&
  !AutomaticChoiceRecordRows.isChanged(row)

/** Where a label sorts among a group's listed rows: Update, Create, then not added or needed, then linked. */
const LABEL_RANK: { readonly [Label in AutomaticChoiceRecordRows.RowLabel]: number } = {
  Update: 1,
  Create: 2,
  DontAdd: 3,
  Unneeded: 3,
  LinkToExisting: 4,
}

/**
 * The order of a group's listed rows: the rows the reviewer changed first,
 * then by label ({@link LABEL_RANK}); a stable sort keeps plan order among
 * equals.
 */
const rowOrder: Order.Order<Row> = Order.combine(
  Order.mapInput(Order.reverse(Order.boolean), AutomaticChoiceRecordRows.isChanged),
  Order.mapInput(Order.number, (row: Row) => LABEL_RANK[row.label])
)

/** The group of `rows`, all of `resourceType`, in plan order: listed in {@link rowOrder}, the same as existing folded. */
const groupOf = (resourceType: string, rows: readonly Row[]): Group => {
  const [listed, folded] = Arr.partition(rows, isSameAsExisting)
  return {
    resourceType,
    listed: Arr.sort(listed, rowOrder),
    folded,
    counts: PlanTotals.makeCounts((label) => rows.filter((row) => row.label === label).length, 0),
  }
}

/**
 * What the sections are read from: a review's files as read, its plan
 * (whose record references say who references each record), its
 * resolution and possible merges, and when it was read.
 */
type ReviewedPlan = Pick<
  Review,
  'batchCopies' | 'plan' | 'resolution' | 'possibleMerges' | 'readAt'
>

/** Whether a row shows a Patient or a Practitioner. */
const isPerson = (row: Row): boolean =>
  PEOPLE_TYPES.includes(AutomaticChoiceRecordRows.resourceTypeOf(row))

/** A file set's id over its format and its files (`FormatDecode.makeId`). */
const idOfOrigin = ({ format, pickedFiles }: FileSetOrigin.Type): string =>
  FormatDecode.makeId(format, pickedFiles)

/** The file set a row's record is listed under, by its id. */
const fileSetIdOf = (row: Row): string =>
  idOfOrigin(AutomaticChoiceRecordRows.entryOf(row).record.listedUnder)

/** Whether `format` has settings a reviewer can change: a settings picker in the registry. */
const hasSettings = (format: FormatKind): boolean =>
  formatRegistry[format].SettingsPicker !== undefined

/**
 * Every file set of one format's read, in the order of its first picked
 * file among the files the format claimed: each set Place
 * finished, and, when the format has settings, each file it could not read
 * as a set of its own, since a setting may be why and its settings are
 * where that is put right.
 */
const fileSetsOfFormat = (
  formatCopies: FormatCopies<FormatKind>
): readonly FileSetOrigin.Type[] => {
  const finished = groupInOrder(formatCopies.copies, ({ origin }) => idOfOrigin(origin)).map(
    ({ items }) => Arr.headNonEmpty(items).origin
  )
  const unreadable = hasSettings(formatCopies.format)
    ? formatCopies.unreadableFiles.map(({ pickedFile }) =>
        FileSetOrigin.fromPickedFiles(formatCopies.format, [pickedFile])
      )
    : []
  const positionOf = (origin: FileSetOrigin.Type): number =>
    formatCopies.files.findIndex(({ id }) => id === Arr.headNonEmpty(origin.pickedFiles).id)
  return Arr.sort(
    Arr.dedupeWith([...finished, ...unreadable], FileSetOrigin.equivalence),
    Order.mapInput(Order.number, positionOf)
  )
}

/**
 * The sections of the automatic-choice records, from `review`, each record
 * titled as `referencedRecords` titles it: every record that
 * needs no decision (`PlanEntry.needsDecision` false), each in exactly
 * one group.
 *
 * @remarks
 * The people come first, one group per type of {@link PEOPLE_TYPES} that
 * has one, wherever they come from, and only when there is one. Then one
 * section per file set as the files were read: format by format in registry
 * order, each format's sets in the order of their first picked files
 * ({@link fileSetsOfFormat}), so a section keeps its place when a format is
 * read again. A set's records are in groups by type in the order the types
 * first come; a record several file sets bring is listed under one of them
 * (`IncomingRecord.Type`'s `listedUnder`). A set has a section when it has a
 * record, when its decode noted something, or when its format has settings,
 * so its notes and its settings have a home.
 */
const sectionsOf = (
  review: ReviewedPlan,
  referencedRecords: ReferencedRecords
): readonly Section[] => {
  const [others, people] = Arr.partition(
    AutomaticChoiceRecordRows.rowsOf(review, referencedRecords),
    isPerson
  )
  const peopleGroups = Arr.sort(
    groupInOrder(people, AutomaticChoiceRecordRows.resourceTypeOf).map(({ key, items }) =>
      groupOf(key, items)
    ),
    Order.mapInput(Order.number, ({ resourceType }: Group) => PEOPLE_TYPES.indexOf(resourceType))
  )
  const rowsByFileSet = HashMap.fromIterable(
    groupInOrder(others, fileSetIdOf).map(({ key, items }) => [key, items] as const)
  )
  const notesByFileSet = HashMap.fromIterable(
    review.batchCopies.formats.flatMap(({ notes }) =>
      notes.map(({ origin, notes: noted }) => [idOfOrigin(origin), noted] as const)
    )
  )
  const fileSetSections = review.batchCopies.formats.flatMap((formatCopies) => {
    const origins = fileSetsOfFormat(formatCopies)
    return Arr.filterMap(origins, (origin) => {
      const id = idOfOrigin(origin)
      const rows = HashMap.get(rowsByFileSet, id).pipe(Option.getOrElse((): readonly Row[] => []))
      const notes = HashMap.get(notesByFileSet, id).pipe(
        Option.getOrElse((): readonly string[] => [])
      )
      const hasSomethingToShow =
        rows.length > 0 || notes.length > 0 || hasSettings(formatCopies.format)
      return Option.liftPredicate(
        Section.FileSet({
          origin,
          format: formatCopies.format,
          groups: Arr.map(
            groupInOrder(rows, AutomaticChoiceRecordRows.resourceTypeOf),
            ({ key, items }) => groupOf(key, items)
          ),
          notes,
          formatFileSets: origins.length,
        }),
        () => hasSomethingToShow
      )
    })
  })
  return [
    ...(peopleGroups.length === 0 ? [] : [Section.People({ groups: peopleGroups })]),
    ...fileSetSections,
  ]
}

/** The groups of `section`. */
const groupsOf = (section: Section): readonly Group[] => section.groups

/** Every row of `group`, listed then folded. */
const rowsOfGroup = (group: Group): readonly Row[] => [...group.listed, ...group.folded]

/** How many records `sections` hold. */
const recordCountOf = (sections: readonly Section[]): number =>
  Num.sumAll(sections.flatMap(groupsOf).map((group) => rowsOfGroup(group).length))

export { hasSettings, recordCountOf, rowsOfGroup, Section, sectionsOf }
export type { Group, ReviewedPlan }
