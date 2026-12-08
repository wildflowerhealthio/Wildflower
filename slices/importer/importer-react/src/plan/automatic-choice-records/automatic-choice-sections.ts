/**
 * Automatic-choice sections: the records of an import plan whose choice the
 * suggestion made, in the sections their part of the page lists them in:
 * the people first, then one section per file set, each section's rows by
 * FHIR resource type, with what the set's decode noted.
 *
 * @packageDocumentation
 */
import { FileSetOrigin, type FormatCopies } from '@wildflowerhealthio/importer-core/domain'
import { type FormatKind } from '@wildflowerhealthio/importer-core/formats'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Data, HashMap, Number as Num, Option, Order } from 'effect'

import { formatRegistry } from '../../registry.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as ResourceTypeRows from './resource-type-group/resource-type-rows.ts'

type Row = AutomaticChoiceRecordRows.Row

/**
 * A section of Decided automatically: the `People` (Patient and
 * Practitioner, whichever file set brought them), or one file set
 * (`FileSet`, by its `origin`): the other records it brought, by resource
 * type, and what its decode noted.
 */
type Section = Data.TaggedEnum<{
  People: { readonly rowsByResourceType: readonly ResourceTypeRows.Type[] }
  FileSet: {
    readonly origin: FileSetOrigin.Type
    /** The registered format that read it: `origin`'s. */
    readonly format: FormatKind
    readonly rowsByResourceType: readonly ResourceTypeRows.Type[]
    /** What its decode noted, in the order noted. */
    readonly notes: readonly string[]
    /** How many file sets of its format the import holds, its own included: its format's settings are each one's. */
    readonly formatFileSets: number
  }
}>

const Section = Data.taggedEnum<Section>()

/**
 * What the sections are read from: a review's files as read, its plan
 * (whose record references say who references each record), its
 * resolution and possible merges, and when it was read.
 */
type ReviewedPlan = Pick<
  Review,
  'batchCopies' | 'plan' | 'resolution' | 'possibleMerges' | 'readAt'
>

/** A file set's id over its format and its files (`FormatDecode.makeId`). */
const idOfOrigin = ({ format, pickedFiles }: FileSetOrigin.Type): string =>
  FormatDecode.makeId(format, pickedFiles)

/** The file set a row's record is listed under, by its id. */
const fileSetIdOf = (row: Row): string => idOfOrigin(row.entry.record.listedUnder)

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

/** `rows` by resource type, in the order the types first come (`ResourceTypeRows.fromRows`). */
const rowsByResourceTypeOf = (rows: readonly Row[]): readonly ResourceTypeRows.Type[] =>
  groupInOrder(rows, AutomaticChoiceRecordRows.resourceTypeOf).map(({ key, items }) =>
    ResourceTypeRows.fromRows(key, items)
  )

/**
 * The sections of the automatic-choice records, from `review`, each record
 * titled as `referencedRecords` titles it: every record that
 * needs no decision (`PlanEntry.needsDecision` false), each in exactly
 * one section's rows of its resource type.
 *
 * @remarks
 * The people come first, by resource type in the order of
 * `AutomaticChoiceRecordRows.PEOPLE_TYPES`, wherever they come from, and
 * only when there is one. Then one
 * section per file set as the files were read: format by format in registry
 * order, each format's sets in the order of their first picked files
 * ({@link fileSetsOfFormat}), so a section keeps its place when a format is
 * read again. A set's records are by resource type in the order the types
 * first come; a record several file sets bring is listed under one of them
 * (`IncomingRecord.Type`'s `listedUnder`). A set has a section when it has a
 * record, when its decode noted something, or when its format has settings,
 * so its notes and its settings have a home.
 */
const sectionsFromReview = (
  review: ReviewedPlan,
  referencedRecords: ReferencedRecords
): readonly Section[] => {
  const [others, people] = Arr.partition(
    review.resolution
      .filter(AutomaticChoiceRecordRows.isDecidedRecord)
      .map((decided) =>
        AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
      ),
    AutomaticChoiceRecordRows.isPerson
  )
  const peopleByResourceType = Arr.sort(
    rowsByResourceTypeOf(people),
    Order.mapInput(Order.number, ({ resourceType }: ResourceTypeRows.Type) =>
      AutomaticChoiceRecordRows.PEOPLE_TYPES.indexOf(resourceType)
    )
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
      return hasSomethingToShow
        ? Option.some(
            Section.FileSet({
              origin,
              format: formatCopies.format,
              rowsByResourceType: rowsByResourceTypeOf(rows),
              notes,
              formatFileSets: origins.length,
            })
          )
        : Option.none()
    })
  })
  return [
    ...(peopleByResourceType.length === 0
      ? []
      : [Section.People({ rowsByResourceType: peopleByResourceType })]),
    ...fileSetSections,
  ]
}

/** How many records `sections` hold. */
const recordCountOf = (sections: readonly Section[]): number =>
  Num.sumAll(
    sections.flatMap(({ rowsByResourceType }) =>
      rowsByResourceType.map(ResourceTypeRows.recordCountOf)
    )
  )

export { hasSettings, recordCountOf, Section, sectionsFromReview }
export type { ReviewedPlan }
