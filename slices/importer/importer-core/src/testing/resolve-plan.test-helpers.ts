import { DateTime, Option } from 'effect'

import * as ImportPlan from '../domain/plan/import-plan.ts'
import * as PlanEntry from '../domain/plan/plan-entry.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import * as Suggestion from '../domain/plan/suggestion.ts'
import type * as FileSetRecord from '../domain/records/file-set-record.ts'
import * as OnePerRecord from '../domain/records/one-per-record.ts'
import * as RecordKeyed from '../domain/records/record-keyed.ts'
import { gradeCandidatesOfImport } from '../planning/plan-batch/grade-candidates.ts'
import { groupFileSetRecords } from '../planning/plan-batch/group-file-set-records.ts'
import { suggestPlan } from '../planning/plan-batch/suggest-plan.ts'
import type * as PlanResolution from '../review/resolve/plan-resolution.ts'
import { resolvePlan } from '../review/resolve/resolve-plan.ts'
import {
  type CandidatesBy,
  type ExternalReferenceTargetsBy,
  noExternalReferenceTargets,
  nothingFoundFor,
} from './import-plan.test-helpers.ts'

/**
 * Builders for the tests of resolving a plan: a plan of file-set records as
 * `planImport` suggests it, the reviewer's choices over it, and the plan
 * resolved at one instant.
 */

/** The instant the tests' plans are resolved at. */
const NOW = DateTime.unsafeMake('2026-11-28T12:00:00Z')

/**
 * The plan of `fileSetRecords`, grouped into records as `planImport` groups them,
 * given candidates by `candidatesBy` and external reference targets by
 * `externalReferenceTargetsBy` (nothing found by default), their matches
 * graded (`gradeCandidatesOfImport`) and
 * suggested (`suggestPlan`).
 */
const planAsSuggestedOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  candidatesBy: CandidatesBy = nothingFoundFor,
  externalReferenceTargetsBy: ExternalReferenceTargetsBy = noExternalReferenceTargets
): ImportPlan.Type => {
  const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
  const { recordsWithMatches, externalReferenceTargetMatches } = gradeCandidatesOfImport({
    recordsWithCandidates: candidatesBy(records),
    recordKeyIndex: recordReferences.recordKeyIndex,
    externalReferenceTargetCandidates: externalReferenceTargetsBy(recordReferences.external),
  })
  return suggestPlan(recordsWithMatches, externalReferenceTargetMatches, recordReferences)
}

/**
 * `plan` with no same-person question: each record one leaves undecided is
 * suggested to be saved as new, as one nobody else matches is.
 */
const withNobodyAskedAbout = (plan: ImportPlan.Type): ImportPlan.Type =>
  ImportPlan.make({
    ...plan,
    samePersonQuestions: [],
    entries: plan.entries.map((entry) =>
      Suggestion.isSavedAsNewWithNoReviewer(entry.suggestion.reason)
        ? PlanEntry.make(
            entry.record,
            Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
          )
        : entry
    ),
  })

/**
 * The plan of `fileSetRecords` as `planImport` suggests it
 * ({@link planAsSuggestedOf}), but for its same-person questions
 * ({@link withNobodyAskedAbout}): for the tests of what a plan does with
 * records, several of them one person's, however they come to be decided.
 */
const planOf = (...args: Parameters<typeof planAsSuggestedOf>): ImportPlan.Type =>
  withNobodyAskedAbout(planAsSuggestedOf(...args))

/** `plan` with the record of `fileSetRecord` given `choice`. */
const withChoiceFor = (
  plan: ImportPlan.Type,
  [fileSetRecord, choice]: readonly [FileSetRecord.Type, RecordChoice.Type]
): ImportPlan.Type => ImportPlan.choose(plan, [RecordKeyed.keyOf(fileSetRecord)], choice)

/** {@link planOf} `fileSetRecords`, the record of each file-set record of `choices` given its choice ({@link withChoiceFor}). */
const planWith = (
  fileSetRecords: readonly FileSetRecord.Type[],
  choices: readonly (readonly [FileSetRecord.Type, RecordChoice.Type])[] = [],
  candidatesBy: CandidatesBy = nothingFoundFor,
  externalReferenceTargetsBy: ExternalReferenceTargetsBy = noExternalReferenceTargets
): ImportPlan.Type =>
  choices.reduce(withChoiceFor, planOf(fileSetRecords, candidatesBy, externalReferenceTargetsBy))

/** `plan` resolved at {@link NOW}. */
const resolutionOf = (plan: ImportPlan.Type): PlanResolution.Type => resolvePlan(NOW, plan)

/** The resolved record of `fileSetRecord`'s record in `resolution`. */
const resolvedOf = (
  resolution: PlanResolution.Type,
  fileSetRecord: FileSetRecord.Type
): PlanResolution.ResolvedRecord =>
  Option.getOrThrowWith(
    OnePerRecord.get(resolution, RecordKeyed.keyOf(fileSetRecord)),
    () => new Error(`No record of ${fileSetRecord.batchScopedKey} is resolved`)
  )

export { NOW, planAsSuggestedOf, planOf, planWith, resolutionOf, resolvedOf }
