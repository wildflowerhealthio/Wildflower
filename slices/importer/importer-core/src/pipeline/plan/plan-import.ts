/**
 * Building the import plan: an import's copies matched against the store the
 * caller names and suggested from what it holds.
 *
 * @packageDocumentation
 */
import { Effect } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import type { FindStoredMatch } from '../5-match/find-stored-match.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type * as ImportPlan from './import-plan.ts'

/**
 * The import plan of `copies`: their records ({@link groupPlacedResources})
 * matched by `findMatch` and suggested from what it finds
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param findMatch - `findStoredMatch` to match against the FHIR server, or
 *   `noStore` for an import with no store
 * @returns The plan; fails with whatever `findMatch` fails with
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  findMatch: FindStoredMatch<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return Effect.map(findMatch(records, recordReferences.external), (storedMatch) =>
    suggestPlan(records, recordReferences, storedMatch)
  )
}

export { planImport }
