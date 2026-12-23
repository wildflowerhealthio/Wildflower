/**
 * Suggest a plan: every record of an import suggested in merge order, so
 * that two records merging into one existing record never take one field
 * twice.
 *
 * @packageDocumentation
 */
import { patientReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap, Option } from 'effect'

import {
  ContributionsMemo,
  DifferencesMemo,
  type ExternalReferenceExactMatches,
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  RecordReferences,
  type RecordWithCandidates,
} from '../../domain/index.ts'
import {
  type MergeSequencesByExistingRecord,
  decideEntriesInMergeOrder,
} from '../../merging/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'
import { type BirthDateGivers, birthDateGiversOf } from './is-about-another-person.ts'
import { suggestRecord } from './suggest-record.ts'

/** The Patients of an import, each beside its candidates, by its record's key. */
type PatientsByKey = HashMap.HashMap<RecordKey.Type, RecordWithCandidates.Type>

/** `patients`, by key. */
const patientsByKeyOf = (patients: readonly RecordWithCandidates.Type[]): PatientsByKey =>
  HashMap.fromIterable(patients.map((patient) => [RecordKeyed.keyOf(patient), patient] as const))

/** The one of `patientsByKey` that `recordWithCandidates`'s resource names as its patient; `None` when it names none of them. */
const patientNamedBy = (
  recordReferences: RecordReferences.Type,
  patientsByKey: PatientsByKey,
  recordWithCandidates: RecordWithCandidates.Type
): Option.Option<RecordWithCandidates.Type> =>
  patientReferenceOf(IncomingResource.resourceOf(recordWithCandidates)).pipe(
    Option.flatMap((heldReference) =>
      RecordKeyIndex.recordKeyNamedBy(recordReferences.recordKeyIndex, heldReference)
    ),
    Option.flatMap((key) => HashMap.get(patientsByKey, key))
  )

/**
 * The plan's entry for `recordWithCandidates`: the record with candidates and its
 * suggestion, with nothing chosen and nothing edited. Its differences are
 * measured with `accumulatedIntoExisting` applied: what has accumulated
 * into existing when its record's turn comes.
 */
const suggestedEntryOf = (
  recordReferences: RecordReferences.Type,
  patientsByKey: PatientsByKey,
  birthDateGivers: BirthDateGivers,
  differencesMemo: DifferencesMemo.Type,
  contributionsMemo: ContributionsMemo.Type,
  accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
  recordWithCandidates: RecordWithCandidates.Type
): PlanEntry.Type =>
  PlanEntry.make(
    recordWithCandidates,
    suggestRecord({
      recordWithCandidates,
      patient: patientNamedBy(recordReferences, patientsByKey, recordWithCandidates),
      birthDateGivers,
      isReferenced: RecordReferences.isReferenced(
        recordReferences,
        RecordKeyed.keyOf(recordWithCandidates.record)
      ),
      accumulatedIntoExisting,
      differencesMemo,
      contributionsMemo,
    })
  )

/**
 * The plan of `recordsWithCandidates`. Every record is suggested from what the
 * server holds of it, with nothing chosen and nothing edited. The entries
 * are in plan order, beside `externalReferenceExactMatches` and
 * `recordReferences`. The plan holds the differences memo of those
 * records (`DifferencesMemo.make`), the one every suggestion was measured
 * with, and the contributions memo the suggestions applied what had
 * accumulated into existing through (`ContributionsMemo.make`).
 *
 * @param recordsWithCandidates - What Find candidates gives: the import's records, in plan
 *   order, each beside what the server holds of it and the id it is written
 *   under if it is saved as new
 * @param externalReferenceExactMatches - What Find external reference targets
 *   gives: the import's external references, each beside the server records
 *   found for its target
 * @param recordReferences - The references between the records
 *   (`groupFileSetRecords`)
 *
 * @remarks
 * Records are suggested in merge order (`decideEntriesInMergeOrder`,
 * `IncomingRecord.mergeOrder`). Several records can be suggested to merge
 * into one server record. Each of them has its differences measured
 * against that record with what has accumulated into it applied
 * (`MergeSequencesByExistingRecord.applyTo`). So two suggestions never take
 * one field twice, and a decoded record never leaves a field to an
 * implied record the write may drop. References compare by what they name
 * (`EquivalentLiteralReferences`), not by their literal. The plan holds the memo
 * its suggestions filled, and the contributions memo too, so its first
 * possible merges read the contributions, the records with them applied and
 * the differences Suggest found.
 */
const suggestPlan = (
  recordsWithCandidates: RecordsWithCandidates.Type,
  externalReferenceExactMatches: ExternalReferenceExactMatches.Type,
  recordReferences: RecordReferences.Type
): ImportPlan.Type => {
  const differencesMemo = DifferencesMemo.make(recordsWithCandidates)
  const contributionsMemo = ContributionsMemo.make()
  const patients = recordsWithCandidates.filter(
    (record) => IncomingResource.resourceTypeOf(record) === 'Patient'
  )
  const patientsByKey = patientsByKeyOf(patients)
  const birthDateGivers = birthDateGiversOf(IncomingRecord.inMergeOrder(patients))
  /** The entry made for the next record in merge order, suggested with what has accumulated into existing. */
  const suggestNext = (
    accumulatedIntoExisting: MergeSequencesByExistingRecord.Type,
    recordWithCandidates: RecordWithCandidates.Type
  ): PlanEntry.Type =>
    suggestedEntryOf(
      recordReferences,
      patientsByKey,
      birthDateGivers,
      differencesMemo,
      contributionsMemo,
      accumulatedIntoExisting,
      recordWithCandidates
    )
  return ImportPlan.make({
    entries: decideEntriesInMergeOrder(contributionsMemo, recordsWithCandidates, suggestNext),
    recordReferences,
    differencesMemo,
    contributionsMemo,
    externalReferenceExactMatches,
  })
}

export { suggestPlan }
