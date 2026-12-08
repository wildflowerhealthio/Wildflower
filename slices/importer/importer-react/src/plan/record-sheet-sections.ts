/**
 * Record sheet sections: what each section of a record's sheet shows, read
 * off the review, and which of them the sheet shows at all.
 *
 * @packageDocumentation
 */
import {
  IncomingRecord,
  PlanEntry,
  RecordChoice,
  RecordReferences,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'

import * as MergeDifferences from './merge-differences.ts'
import * as PlanSections from './plan-sections.ts'
import * as ReasonTag from './reason-tag.ts'
import * as SheetReferences from './record-sheet-references.ts'
import { type ReferencedRecords, rowTitleOf } from './row-text.ts'

/** What **On import** shows of the record's choice, beside its entry. */
interface OnImport {
  /** How many records reference it (`RecordReferences.referrersOf`). */
  readonly referrers: number
  readonly possibleMerges: readonly PossibleMerge[]
  readonly suggestionReason: string
}

/** What **Referencing records** shows while the record is not added. */
interface ReferencingRecords {
  readonly referrers: Arr.NonEmptyReadonlyArray<SheetReferences.Referrer>
  /** How many referrers are left with a subject that is no linked Patient record; none for a record that is no Patient. */
  readonly withoutLinkedPatient: number
}

/**
 * Every section of one record's sheet, each that can be absent an `Option`:
 * `None` when the sheet does not show it.
 */
interface Type {
  /** The record's title (`rowTitleOf`), which its sections name it by. */
  readonly title: string
  readonly onImport: OnImport
  /** **Changed fields**: shown while the record's choice merges into a possible merge that differs on something. */
  readonly changedFields: Option.Option<MergeDifferences.ChosenMerge>
  /** **Referencing records**: shown while the record is not added and something references it. */
  readonly referencingRecords: Option.Option<ReferencingRecords>
  /** **Referenced by**: shown while something references the record. */
  readonly referencedBy: Option.Option<Arr.NonEmptyReadonlyArray<SheetReferences.ReferrerCount>>
  /** **References**: shown while the record makes a reference with something to show. */
  readonly referencesMade: Option.Option<Arr.NonEmptyReadonlyArray<SheetReferences.ReferenceMade>>
  /** The literal the record is written under or links to (Details); `None` when it is not added. */
  readonly literalReference: Option.Option<string>
}

/** How many of `referrers` are left with no linked Patient record when `record`, a Patient, is not added; none for any other record. */
const withoutLinkedPatientOf = (
  record: IncomingRecord.Type,
  referrers: readonly SheetReferences.Referrer[]
): number =>
  IncomingRecord.resourceTypeOf(record) === 'Patient'
    ? SheetReferences.subjectReferrersIn(referrers)
    : 0

/** The sections of `resolved`'s sheet, read off `review`, every record titled by `referencedRecords`. */
const of = (
  review: Review,
  referencedRecords: ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): Type => {
  const { entry, label, id } = resolved
  const { record } = entry
  const referrers = RecordReferences.referrersOf(review.plan.recordReferences, record.key).length
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, record.key)
  const choice = PlanEntry.effectiveChoice(entry)
  const referringRecords = Option.liftPredicate(
    SheetReferences.referrersOf(referencedRecords, review, record.key),
    Arr.isNonEmptyReadonlyArray
  )
  return {
    title: rowTitleOf(review.readAt, entry),
    onImport: {
      referrers,
      possibleMerges,
      suggestionReason: ReasonTag.suggestionReasonOf({
        entry,
        possibleMerges,
        suggestedDifferences: PlanSections.suggestedDifferencesOf(review.possibleMerges, entry),
        label,
        referrers,
      }),
    },
    changedFields: MergeDifferences.chosenMergeWithDifferencesOf(possibleMerges, choice),
    referencingRecords: referringRecords.pipe(
      Option.filter(() => Option.exists(choice, RecordChoice.is('DontAdd'))),
      Option.map((referrersOfNotAdded): ReferencingRecords => ({
        referrers: referrersOfNotAdded,
        withoutLinkedPatient: withoutLinkedPatientOf(record, referrersOfNotAdded),
      }))
    ),
    referencedBy: referringRecords.pipe(
      Option.map(SheetReferences.countsByFieldOf),
      Option.filter(Arr.isNonEmptyReadonlyArray)
    ),
    referencesMade: Option.liftPredicate(
      SheetReferences.referencesMadeBy(referencedRecords, resolved),
      Arr.isNonEmptyReadonlyArray
    ),
    literalReference: Option.map(id, (idIfAdded) =>
      IncomingRecord.literalReferenceUnder(record, idIfAdded)
    ),
  }
}

export { of }
export type { OnImport, ReferencingRecords, Type }
