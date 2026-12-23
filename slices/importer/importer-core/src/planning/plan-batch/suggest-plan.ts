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
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordKeyIndex,
  type RecordReferences,
  RecordReviewed,
  type RecordWithCandidates,
} from '../../domain/index.ts'
import {
  type DecidedAhead,
  decideEntriesInMergeOrder,
  entryAheadMergedIntoOf,
} from '../../merging/index.ts'
import type * as RecordsWithCandidates from './find-on-server/records-with-candidates.ts'
import * as IncomingPeople from './incoming-people.ts'
import { type MatchedIncoming, suggestRecord } from './suggest-record.ts'

/** The Patients of an import, each beside its candidates, by its record's key. */
type PatientsByKey = HashMap.HashMap<RecordKey.Type, RecordWithCandidates.Type>

/** The Patients among `recordsWithCandidates`, by key. */
const patientsByKeyOf = (recordsWithCandidates: RecordsWithCandidates.Type): PatientsByKey =>
  HashMap.fromIterable(
    recordsWithCandidates
      .filter((record) => IncomingResource.resourceTypeOf(record) === 'Patient')
      .map((patient) => [RecordKeyed.keyOf(patient), patient] as const)
  )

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
 * What `entry`, decided ahead, goes into: its own new record, the new record
 * or the server record it merges into; `None` when nothing is chosen for it.
 */
const recordGoneInto = (
  contributionsMemo: ContributionsMemo.Type,
  decidedAhead: DecidedAhead,
  entry: PlanEntry.Type
): MatchedIncoming['goesInto'] => {
  const savedAsNew = RecordReviewed.isSavedAsNew(entry)
    ? Option.some(entry)
    : entryAheadMergedIntoOf(decidedAhead, entry)
  return Option.map(savedAsNew, (newEntry) => ({
    into: ContributionsMemo.newRecordOf(contributionsMemo, newEntry),
    incomingKey: Option.some(RecordKeyed.keyOf(newEntry)),
  })).pipe(
    Option.orElse(() =>
      RecordReviewed.effectiveChoiceOf(entry).pipe(
        Option.flatMap(RecordChoice.existingIfMerge),
        Option.map((into) => ({ into, incomingKey: Option.none() }))
      )
    )
  )
}

/** What the suggestions of a plan's records are read from, the same for each of them. */
interface SuggestingFrom {
  readonly recordReferences: RecordReferences.Type
  readonly patientsByKey: PatientsByKey
  readonly incomingPeople: IncomingPeople.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly contributionsMemo: ContributionsMemo.Type
}

/**
 * The plan's entry for `recordWithCandidates`: the record with candidates, its
 * suggestion and its incoming matches, with nothing chosen and nothing
 * edited. Its differences are measured with what the entries ahead have
 * accumulated into records applied.
 */
const suggestedEntryOf = (
  {
    recordReferences,
    patientsByKey,
    incomingPeople,
    differencesMemo,
    contributionsMemo,
  }: SuggestingFrom,
  decidedAhead: DecidedAhead,
  recordWithCandidates: RecordWithCandidates.Type
): PlanEntry.Type => {
  const { incomingMatches, sharesIdentifierWithAnotherPerson } = IncomingPeople.matchesOf(
    incomingPeople,
    RecordKeyed.keyOf(recordWithCandidates)
  )
  const matchedIncoming = incomingMatches.map(({ key, grade }): MatchedIncoming =>
    HashMap.get(decidedAhead.entriesAhead, key).pipe(
      Option.match({
        onSome: (entry) => ({
          grade,
          goesInto: recordGoneInto(contributionsMemo, decidedAhead, entry),
          isAsked: RecordReviewed.isAskedOfReviewer(entry),
        }),
        onNone: () => ({
          grade,
          goesInto: Option.map(IncomingPeople.serverRecordOf(incomingPeople, key), (into) => ({
            into,
            incomingKey: Option.none(),
          })),
          isAsked: false,
        }),
      })
    )
  )
  return PlanEntry.make(
    recordWithCandidates,
    suggestRecord({
      recordWithCandidates,
      patient: patientNamedBy(recordReferences, patientsByKey, recordWithCandidates),
      matchedIncoming,
      sharesIdentifierWithAnotherPerson,
      accumulatedIntoRecords: decidedAhead.accumulatedIntoRecords,
      differencesMemo,
      contributionsMemo,
    }),
    incomingMatches
  )
}

/**
 * The plan of `recordsWithCandidates`. Every record is suggested from what the
 * server holds of it, with nothing chosen and nothing edited. The entries
 * are in plan order, beside `externalReferenceExactMatches` and
 * `recordReferences`. The plan holds the differences memo of those
 * records (`DifferencesMemo.make`), the one every suggestion was measured
 * with, and the contributions memo the suggestions applied what had
 * accumulated into records through (`ContributionsMemo.make`).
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
 * (`MergeSequencesByRecordMergedInto.applyTo`). So two suggestions never take
 * one field twice, and a decoded record never leaves a field to an
 * implied record the write may drop. A person is also matched with the
 * people ahead of it and those with one identity match on the server
 * (`IncomingPeople.matchesOf`), each offered as what it goes into. References compare by what they name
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
  const suggestingFrom = {
    recordReferences,
    patientsByKey: patientsByKeyOf(recordsWithCandidates),
    incomingPeople: IncomingPeople.make(recordsWithCandidates),
    differencesMemo,
    contributionsMemo,
  }
  /** The entry made for the next record in merge order, suggested with what is decided ahead of it. */
  const suggestNext = (
    decidedAhead: DecidedAhead,
    recordWithCandidates: RecordWithCandidates.Type
  ): PlanEntry.Type => suggestedEntryOf(suggestingFrom, decidedAhead, recordWithCandidates)
  return ImportPlan.make({
    entries: decideEntriesInMergeOrder(contributionsMemo, recordsWithCandidates, suggestNext),
    recordReferences,
    differencesMemo,
    contributionsMemo,
    externalReferenceExactMatches,
  })
}

export { suggestPlan }
