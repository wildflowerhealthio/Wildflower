/**
 * Automatic-choice sections: the records of an import plan whose choice the
 * suggestion made, in the sections their part of the page lists them in:
 * the people first, then one section per file set, each section's rows by
 * FHIR resource type, with what the set's decode noted. Each section's
 * component decides what it shows of its data, if anything.
 *
 * @packageDocumentation
 */
import {
  IncomingResource,
  notesOf,
  type FileSet as PlacedFileSet,
  RecordFileSets,
} from '@wildflowerhealthio/importer-core/domain'
import { type FormatKind } from '@wildflowerhealthio/importer-core/formats'
import type { Review } from '@wildflowerhealthio/importer-core/review'
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, HashMap, Number as Num, Option, Order, Predicate } from 'effect'

import { formatRegistry } from '../../registry.ts'
import type { ReferencedRecords } from '../wording/row-text.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as ResourceTypeRows from './resource-type-group/resource-type-rows.ts'

type Row = AutomaticChoiceRecordRows.Row

/**
 * One file set's section of Decided automatically: the file set, the
 * records it brought other than the people, by resource type, and the notes
 * its section says.
 */
interface FileSet {
  /** The file set as Place gave it, read or not, with the settings it was read under. */
  readonly placed: PlacedFileSet.Type
  readonly rowsByResourceType: readonly ResourceTypeRows.Type[]
  /**
   * The notes its section says, in order: its notes (`notesOf`) but for an
   * action-required one, which the page says above the write bar instead
   * (`actionRequiredNotesOf`).
   */
  readonly notesSaidInSection: readonly FileSetNote.Type[]
}

/**
 * The sections of Decided automatically: the `people` (Patient and
 * Practitioner, whichever file set brought them) by resource type, empty
 * when there are none, then one section per file set.
 */
interface Sections {
  readonly people: readonly ResourceTypeRows.Type[]
  readonly fileSets: readonly FileSet[]
}

/**
 * What the sections are read from: a review's file sets as read, its plan
 * (whose record references say who references each record), its
 * resolution and possible merges, and when it was read.
 */
type ReviewedPlan = Pick<Review, 'fileSets' | 'plan' | 'resolution' | 'possibleMerges' | 'readAt'>

/** The id of the file set a row's record is listed under: the one its resource was taken from. */
const fileSetIdOf = (row: Row): PlacedFileSet.Id<FormatKind> => RecordFileSets.takenFrom(row)

/** Whether `format` has settings a reviewer can change: a settings picker in the registry. */
const hasSettings = (format: FormatKind): boolean =>
  formatRegistry[format].SettingsPicker !== undefined

/** `rows` by resource type, in the order the types first come (`ResourceTypeRows.fromRows`). */
const groupByResourceType = (rows: readonly Row[]): readonly ResourceTypeRows.Type[] =>
  groupInOrder(rows, IncomingResource.resourceTypeOf).map(({ key, items }) =>
    ResourceTypeRows.fromRows(key, items)
  )

/**
 * The sections of the automatic-choice records, from `review`, each record
 * titled as `referencedRecords` titles it: every record that
 * needs no decision (`RecordReviewed.isAskedOfReviewer` false), each in exactly
 * one section's rows of its resource type.
 *
 * @remarks
 * The people are by resource type in the order of
 * `AutomaticChoiceRecordRows.PEOPLE_TYPES`, wherever they come from. There
 * is one section per file set as the files were read, in plan order (format
 * by format in registry order, each format's sets in the order of their
 * first picked files), so a section keeps its place when a file set is read
 * again; a file set that could not be read is one section, whatever number
 * of files it holds. A set's records are by resource type in the order the
 * types first come; a record several file sets bring is listed under one of
 * them (`RecordFileSets.takenFrom`). A set has a section when it
 * has a record, when it has a note its section says, or when its format has
 * settings, so its notes and its settings have a home.
 */
const sectionsFromReview = (
  review: ReviewedPlan,
  referencedRecords: ReferencedRecords
): Sections => {
  const [others, people] = Arr.partition(
    review.resolution
      .filter(AutomaticChoiceRecordRows.isDecidedRecord)
      .map((decided) =>
        AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
      ),
    AutomaticChoiceRecordRows.isPerson
  )
  const peopleByResourceType = Arr.sort(
    groupByResourceType(people),
    Order.mapInput(Order.number, ({ resourceType }: ResourceTypeRows.Type) =>
      AutomaticChoiceRecordRows.PEOPLE_TYPES.indexOf(resourceType)
    )
  )
  const rowsByFileSet = HashMap.fromIterable(
    groupInOrder(others, fileSetIdOf).map(({ key, items }) => [key, items] as const)
  )
  const fileSets = Arr.filterMap(review.fileSets, (placed) => {
    const rows = HashMap.get(rowsByFileSet, placed.id).pipe(
      Option.getOrElse((): readonly Row[] => [])
    )
    const notesSaidInSection = notesOf(formatRegistry, review, placed).filter(
      Predicate.not(FileSetNote.is('ActionRequired'))
    )
    const hasSomethingToShow =
      rows.length > 0 || notesSaidInSection.length > 0 || hasSettings(placed.format)
    return hasSomethingToShow
      ? Option.some({
          placed,
          rowsByResourceType: groupByResourceType(rows),
          notesSaidInSection,
        })
      : Option.none()
  })
  return { people: peopleByResourceType, fileSets }
}

/** Every section's rows of each resource type: the people's, then each file set's. */
const rowsByResourceTypeOf = ({ people, fileSets }: Sections): readonly ResourceTypeRows.Type[] => [
  ...people,
  ...fileSets.flatMap(({ rowsByResourceType }) => rowsByResourceType),
]

/** Whether `sections` show nothing: no people and no file set. */
const isEmpty = ({ people, fileSets }: Sections): boolean =>
  people.length === 0 && fileSets.length === 0

/** How many records `sections` hold. */
const recordCountOf = (sections: Sections): number =>
  Num.sumAll(rowsByResourceTypeOf(sections).map(ResourceTypeRows.recordCountOf))

export { hasSettings, isEmpty, recordCountOf, rowsByResourceTypeOf, sectionsFromReview }
export type { FileSet, ReviewedPlan, Sections }
