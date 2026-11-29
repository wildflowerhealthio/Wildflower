/**
 * Building the import plan: an import's copies matched as the caller names
 * and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { Effect } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import type { MatchRecords } from '../5-match/match-records.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type * as ImportPlan from './import-plan.ts'

/**
 * The import plan of `copies`: their records (`groupPlacedResources`)
 * matched by `matchRecords` and suggested from what it finds
 * ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param matchRecords - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server
 * @returns The plan; fails with whatever `matchRecords` fails with
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  matchRecords: MatchRecords<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return Effect.map(matchRecords(records, recordReferences.external), (matchedRecords) =>
    suggestPlan(matchedRecords, recordReferences)
  )
}

export { planImport }
