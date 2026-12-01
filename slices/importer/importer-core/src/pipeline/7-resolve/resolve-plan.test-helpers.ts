import { DateTime, Equal } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as MatchedRecords from '../5-match/matched-records.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import { countingMinter, type MatchedBy } from '../plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import type * as RecordChoice from '../plan/record-choice.ts'
import type * as PlanResolution from './plan-resolution.ts'
import { resolvePlan } from './resolve-plan.ts'

/**
 * Builders for the tests of resolving a plan: a plan of copies as
 * `planImport` suggests it, its fresh ids counted, the reviewer's choices
 * over it, and the plan resolved at one instant.
 */

/** The instant the tests' plans are resolved at. */
const NOW = DateTime.unsafeMake('2026-11-28T12:00:00Z')

/**
 * The plan of `copies`, grouped into records as `planImport` groups them,
 * matched by `matchedBy` (nothing found by default) and suggested, its fresh
 * ids drawn by a counting minter, `minted-1`, `minted-2`, … in plan order.
 */
const planOf = (
  copies: readonly PlacedResource.Type[],
  matchedBy: MatchedBy = MatchedRecords.unmatched
): ImportPlan.Type => {
  const { records, recordReferences } = groupPlacedResources(copies)
  const matchedRecords = matchedBy(records, recordReferences.external)
  return ImportPlan.drawFreshIds(suggestPlan(matchedRecords, recordReferences), countingMinter())
}

/** `plan` with the record of `copy` given `choice`. */
const withChoiceFor = (
  plan: ImportPlan.Type,
  [copy, choice]: readonly [PlacedResource.Type, RecordChoice.Type]
): ImportPlan.Type => ImportPlan.choose(plan, [IncomingRecord.recordKeyOf(copy)], choice)

/** {@link planOf} `copies`, the record of each copy of `choices` given its choice ({@link withChoiceFor}). */
const planWith = (
  copies: readonly PlacedResource.Type[],
  choices: readonly (readonly [PlacedResource.Type, RecordChoice.Type])[] = [],
  matchedBy: MatchedBy = MatchedRecords.unmatched
): ImportPlan.Type => choices.reduce(withChoiceFor, planOf(copies, matchedBy))

/** `plan` resolved at {@link NOW}. */
const resolutionOf = (plan: ImportPlan.Type): PlanResolution.Type => resolvePlan(plan, NOW)

/** The resolved record of `copy`'s record in `resolution`. */
const resolvedOf = (
  resolution: PlanResolution.Type,
  copy: PlacedResource.Type
): PlanResolution.ResolvedRecord => {
  const key = IncomingRecord.recordKeyOf(copy)
  const resolved = resolution.find(({ planned }) => Equal.equals(planned.record.key, key))
  if (resolved === undefined)
    throw new Error(`No record of ${copy.importerAssignedKey} is resolved`)
  return resolved
}

export { NOW, planOf, planWith, resolutionOf, resolvedOf }
