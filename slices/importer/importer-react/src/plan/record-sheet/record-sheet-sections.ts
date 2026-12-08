/**
 * Record sheet sections: what each section of a record's sheet shows, read
 * off the review, and which of them the sheet shows at all.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Difference,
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
import { Array as Arr, type DateTime, HashSet, Option } from 'effect'

import * as FieldValueText from '../field-value-text.ts'
import * as MergeDifferences from '../merge-differences.ts'
import * as PlanSections from '../plan-sections.ts'
import * as ReasonTag from '../reason-tag.ts'
import { type ReferencedRecords, rowTitleOf } from '../wording/row-text.ts'
import * as SheetReferences from './sheet-references.ts'

/** What **On import** shows of the record's choice, beside its entry. */
interface OnImport {
  /** How many records reference it (`RecordReferences.referrersOf`). */
  readonly referrers: number
  readonly possibleMerges: readonly PossibleMerge[]
  readonly suggestionReason: string
}

/** One field **Changed fields** lists: its two values, and what taking it does. */
interface ChangedField {
  readonly field: string
  /** Its value in the existing record (`FieldValueText.differenceTextsOf`). */
  readonly existing: Option.Option<FieldValueText.FieldText>
  /** Its value in the import (`FieldValueText.differenceTextsOf`). */
  readonly incoming: Option.Option<FieldValueText.FieldText>
  /** Whether its values are shown in mono (`FieldValueText.isMonospaced`). */
  readonly isMonospaced: boolean
  /** Whether the merge takes it. */
  readonly isTaken: boolean
  /** Whether the merge takes it over a value the existing record holds (`Difference` `Overwrites`). */
  readonly isOverwritten: boolean
  /** The record's choice with the field taken when it is not, and not when it is (`MergeDifferences.mergeTogglingField`). */
  readonly toggled: RecordChoice.Type
}

/** What **Changed fields** shows: how many fields the merge takes of how many differ, and each field. */
interface ChangedFieldsSection {
  readonly takenShare: MergeDifferences.TakenShare
  readonly fields: Arr.NonEmptyReadonlyArray<ChangedField>
}

/** What **Referencing records** shows while the record is not added. */
interface ReferencingRecordsSection {
  /** How many referrers are left with a subject that is no linked Patient record; `None` for a record that is no Patient, or when none are. */
  readonly withoutLinkedPatient: Option.Option<number>
  /** The first referrers, at most {@link LISTED}. */
  readonly listed: Arr.NonEmptyReadonlyArray<SheetReferences.Referrer>
  /** How many referrers there are beyond those listed; `None` when there are none. */
  readonly more: Option.Option<number>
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
  readonly changedFields: Option.Option<ChangedFieldsSection>
  /** **Referencing records**: shown while the record is not added and something references it. */
  readonly referencingRecords: Option.Option<ReferencingRecordsSection>
  /** **Referenced by**: shown while something references the record. */
  readonly referencedBy: Option.Option<Arr.NonEmptyReadonlyArray<SheetReferences.ReferrerCount>>
  /** **References**: shown while the record makes a reference with something to show. */
  readonly referencesMade: Option.Option<Arr.NonEmptyReadonlyArray<SheetReferences.ReferenceMade>>
  /** The literal the record is written under or links to (Details); `None` when it is not added. */
  readonly literalReference: Option.Option<string>
}

/**
 * What **Changed fields** shows of `chosenMerge`, `incoming` the record's
 * resource as reviewed, its values read at `now`.
 */
const changedFieldsOf = (
  now: DateTime.DateTime,
  incoming: FhirResource,
  { possibleMerge, fieldsTaken, differences }: MergeDifferences.ChosenMerge
): ChangedFieldsSection => ({
  takenShare: MergeDifferences.takenShareOf(differences, fieldsTaken),
  fields: Arr.map(differences, (difference): ChangedField => {
    const { field } = difference
    const isTaken = HashSet.has(fieldsTaken, field)
    return {
      field,
      ...FieldValueText.differenceTextsOf(
        now,
        field,
        possibleMerge.existingWithContributionsApplied,
        incoming
      ),
      isMonospaced: FieldValueText.isMonospaced(field),
      isTaken,
      isOverwritten: isTaken && Difference.is('Overwrites')(difference),
      toggled: MergeDifferences.mergeTogglingField(possibleMerge, fieldsTaken, field),
    }
  }),
})

/** How many referrers **Referencing records** lists before it counts the rest. */
const LISTED = 3

/** What **Referencing records** shows of `referrers`, the records that reference `record`. */
const referencingRecordsOf = (
  record: IncomingRecord.Type,
  referrers: Arr.NonEmptyReadonlyArray<SheetReferences.Referrer>
): ReferencingRecordsSection => ({
  withoutLinkedPatient: Option.liftPredicate(
    SheetReferences.subjectReferrersIn(referrers),
    (subjectReferrers) =>
      IncomingRecord.resourceTypeOf(record) === 'Patient' && subjectReferrers > 0
  ),
  listed: Arr.headNonEmpty(Arr.chunksOf(referrers, LISTED)),
  more: Option.liftPredicate(referrers.length - LISTED, (more) => more > 0),
})

/** The sections of `resolved`'s sheet, read off `review`, every record titled by `referencedRecords`. */
const of = (
  review: Review,
  referencedRecords: ReferencedRecords,
  resolved: PlanResolution.ResolvedRecord
): Type => {
  const { entry, label, id } = resolved
  const { record } = entry
  const referrerCount = RecordReferences.referrersOf(
    review.plan.recordReferences,
    record.key
  ).length
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, record.key)
  const choice = PlanEntry.effectiveChoice(entry)
  const referringRecords = Option.liftPredicate(
    SheetReferences.referrersOf(referencedRecords, review, record.key),
    Arr.isNonEmptyReadonlyArray
  )
  return {
    title: rowTitleOf(review.readAt, entry),
    onImport: {
      referrers: referrerCount,
      possibleMerges,
      suggestionReason: ReasonTag.suggestionReasonOf({
        entry,
        possibleMerges,
        suggestedDifferences: PlanSections.suggestedDifferencesOf(review.possibleMerges, entry),
        label,
        referrers: referrerCount,
      }),
    },
    changedFields: Option.map(
      MergeDifferences.chosenMergeWithDifferencesOf(possibleMerges, choice),
      (chosenMerge) =>
        changedFieldsOf(review.readAt, PlanEntry.reviewedResourceOf(entry), chosenMerge)
    ),
    referencingRecords: referringRecords.pipe(
      Option.filter(() => Option.exists(choice, RecordChoice.is('DontAdd'))),
      Option.map((referrers) => referencingRecordsOf(record, referrers))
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
export type { ChangedField, ChangedFieldsSection, ReferencingRecordsSection, Type }
