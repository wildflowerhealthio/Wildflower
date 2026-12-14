import { DateTime } from 'effect'

import * as ImportPlan from '../domain/plan/import-plan.ts'
import type * as RecordChoice from '../domain/plan/record-choice.ts'
import * as PlacedResource from '../domain/records/placed-resource.ts'
import * as RecordKeyed from '../domain/records/record-keyed.ts'
import * as RecordsWithCandidates from '../planning/plan-batch/find-on-server/records-with-candidates.ts'
import { groupPlacedResources } from '../planning/plan-batch/group-placed-resources.ts'
import { suggestPlan } from '../planning/plan-batch/suggest-plan.ts'
import type * as PlanResolution from '../review/resolve/plan-resolution.ts'
import { resolvePlan } from '../review/resolve/resolve-plan.ts'
import {
  type CandidatesBy,
  type ExternalReferenceTargetsBy,
  noExternalReferenceTargets,
} from './import-plan.test-helpers.ts'

/**
 * Builders for the tests of resolving a plan: a plan of copies as
 * `planImport` suggests it, the reviewer's choices over it, and the plan
 * resolved at one instant.
 */

/** The instant the tests' plans are resolved at. */
const NOW = DateTime.unsafeMake('2026-11-28T12:00:00Z')

/**
 * The plan of `copies`, grouped into records as `planImport` groups them,
 * given candidates by `candidatesBy` and external reference targets by
 * `externalReferenceTargetsBy` (nothing found by default) and suggested
 * (`suggestPlan`).
 */
const planOf = (
  copies: readonly PlacedResource.Type[],
  candidatesBy: CandidatesBy = RecordsWithCandidates.nothingFound,
  externalReferenceTargetsBy: ExternalReferenceTargetsBy = noExternalReferenceTargets
): ImportPlan.Type => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return suggestPlan(
    candidatesBy(records),
    externalReferenceTargetsBy(recordReferences.external),
    recordReferences
  )
}

/** `plan` with the record of `copy` given `choice`. */
const withChoiceFor = (
  plan: ImportPlan.Type,
  [copy, choice]: readonly [PlacedResource.Type, RecordChoice.Type]
): ImportPlan.Type => ImportPlan.choose(plan, [PlacedResource.recordKeyOf(copy)], choice)

/** {@link planOf} `copies`, the record of each copy of `choices` given its choice ({@link withChoiceFor}). */
const planWith = (
  copies: readonly PlacedResource.Type[],
  choices: readonly (readonly [PlacedResource.Type, RecordChoice.Type])[] = [],
  candidatesBy: CandidatesBy = RecordsWithCandidates.nothingFound,
  externalReferenceTargetsBy: ExternalReferenceTargetsBy = noExternalReferenceTargets
): ImportPlan.Type =>
  choices.reduce(withChoiceFor, planOf(copies, candidatesBy, externalReferenceTargetsBy))

/** `plan` resolved at {@link NOW}. */
const resolutionOf = (plan: ImportPlan.Type): PlanResolution.Type => resolvePlan(NOW, plan)

/** The resolved record of `copy`'s record in `resolution`. */
const resolvedOf = (
  resolution: PlanResolution.Type,
  copy: PlacedResource.Type
): PlanResolution.ResolvedRecord => {
  const key = PlacedResource.recordKeyOf(copy)
  const resolved = resolution.find(({ entry }) => RecordKeyed.sameKey(entry, key))
  if (resolved === undefined)
    throw new Error(`No record of ${copy.importerAssignedKey} is resolved`)
  return resolved
}

export { NOW, planOf, planWith, resolutionOf, resolvedOf }
