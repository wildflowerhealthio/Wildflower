import { DateTime, Option } from 'effect'

import * as ImportPlan from '../domain/plan/import-plan.ts'
import type * as RecordChoice from '../domain/plan/record-choice.ts'
import type * as FileSetRecord from '../domain/records/file-set-record.ts'
import * as OnePerRecord from '../domain/records/one-per-record.ts'
import * as RecordKeyed from '../domain/records/record-keyed.ts'
import * as RecordsWithCandidates from '../planning/plan-batch/find-on-server/records-with-candidates.ts'
import { gradeMatchesOfImport } from '../planning/plan-batch/grade-matches.ts'
import { groupFileSetRecords } from '../planning/plan-batch/group-file-set-records.ts'
import { suggestPlan } from '../planning/plan-batch/suggest-plan.ts'
import type * as PlanResolution from '../review/resolve/plan-resolution.ts'
import { resolvePlan } from '../review/resolve/resolve-plan.ts'
import {
  type CandidatesBy,
  countingMinter,
  type ExternalReferenceTargetsBy,
  noExternalReferenceTargets,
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
 * graded (`gradeMatchesOfImport`, an id drawn from a `countingMinter`) and
 * suggested (`suggestPlan`).
 */
const planOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  candidatesBy: CandidatesBy = RecordsWithCandidates.nothingFound,
  externalReferenceTargetsBy: ExternalReferenceTargetsBy = noExternalReferenceTargets
): ImportPlan.Type => {
  const { records, recordReferences } = groupFileSetRecords(fileSetRecords)
  const { recordsWithCandidates, externalReferenceTargetMatches } = gradeMatchesOfImport(
    countingMinter(),
    {
      recordsFound: candidatesBy(records),
      recordKeyIndex: recordReferences.recordKeyIndex,
      externalReferenceTargetsFound: externalReferenceTargetsBy(recordReferences.external),
    }
  )
  return suggestPlan(recordsWithCandidates, externalReferenceTargetMatches, recordReferences)
}

/** `plan` with the record of `fileSetRecord` given `choice`. */
const withChoiceFor = (
  plan: ImportPlan.Type,
  [fileSetRecord, choice]: readonly [FileSetRecord.Type, RecordChoice.Type]
): ImportPlan.Type => ImportPlan.choose(plan, [RecordKeyed.keyOf(fileSetRecord)], choice)

/** {@link planOf} `fileSetRecords`, the record of each file-set record of `choices` given its choice ({@link withChoiceFor}). */
const planWith = (
  fileSetRecords: readonly FileSetRecord.Type[],
  choices: readonly (readonly [FileSetRecord.Type, RecordChoice.Type])[] = [],
  candidatesBy: CandidatesBy = RecordsWithCandidates.nothingFound,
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

export { NOW, planOf, planWith, resolutionOf, resolvedOf }
