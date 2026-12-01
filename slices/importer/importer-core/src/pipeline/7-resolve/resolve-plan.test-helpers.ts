import { Effect, Equal } from 'effect'

import * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import * as MatchedRecords from '../5-match/matched-records.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type { MatchedBy } from '../plan/import-plan.test-helpers.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import type * as RecordChoice from '../plan/record-choice.ts'
import type * as PlanResolution from './plan-resolution.ts'
import { resolvePlan } from './resolve-plan.ts'

/**
 * Builders for the tests of resolving a plan: a plan of copies as
 * `planImport` suggests it, the reviewer's choices over it, a minter that
 * counts, and the plan resolved with it.
 */

/** The plan of `copies`, grouped into records as `planImport` groups them, matched by `matchedBy` (nothing found by default) and suggested. */
const planOf = (
  copies: readonly PlacedResource.Type[],
  matchedBy: MatchedBy = MatchedRecords.unmatched
): ImportPlan.Type => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return suggestPlan(matchedBy(records, recordReferences.external), recordReferences)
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
  matchedBy: MatchedBy = MatchedRecords.unmatched
): ImportPlan.Type => choices.reduce(withChoiceFor, planOf(copies, matchedBy))

/** A minter that counts: `minted-1`, `minted-2`, …. */
const countingMinter = (): (() => string) => {
  let minted = 0
  return () => {
    minted += 1
    return `minted-${minted}`
  }
}

/** `plan` resolved with a counting minter. */
const resolutionOf = (plan: ImportPlan.Type): PlanResolution.Type =>
  Effect.runSync(resolvePlan(plan, countingMinter()))

/** The resolved record of `copy`'s record in `resolution`. */
const resolvedOf = (
  resolution: PlanResolution.Type,
  copy: PlacedResource.Type
): PlanResolution.ResolvedRecord => {
  const key = PlacedResource.recordKeyOf(copy)
  const resolved = resolution.find(({ planned }) => Equal.equals(planned.record.key, key))
  if (resolved === undefined)
    throw new Error(`No record of ${copy.importerAssignedKey} is resolved`)
  return resolved
}

export { planOf, planWith, resolutionOf, resolvedOf }
