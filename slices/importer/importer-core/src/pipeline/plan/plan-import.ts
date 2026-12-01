/**
 * Building the import plan: an import's copies matched as the caller names
 * and suggested from what the server holds.
 *
 * @packageDocumentation
 */
import { Effect } from 'effect'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import { groupPlacedResources } from '../4-group/group-placed-resources.ts'
import type { Matcher } from '../5-match/matcher.ts'
import { thatThrowsIfAnswersDifferFromInput } from '../5-match/that-throws-if-answers-differ-from-input.ts'
import { suggestPlan } from '../6-suggest/suggest-plan.ts'
import type * as ImportPlan from './import-plan.ts'

/**
 * The import plan of `copies`. Their records (`groupPlacedResources`) are
 * matched by `matcher`, which gives each its id if saved as new. The
 * records are then suggested from what `matcher` found ({@link suggestPlan}).
 *
 * @param copies - Every copy of every record of the import, in plan order
 * @param matcher - `matchAgainstServer` to match against the FHIR
 *   server, or `noServer` for an import with no server
 * @returns The plan; fails with whatever `matcher` fails with, and dies
 *   when the matcher answers about other records or external references
 *   than the ones it was asked about
 *   (`thatThrowsIfAnswersDifferFromInput`): a plan is of the records it was
 *   asked to plan
 */
const planImport = <E, R>(
  copies: readonly PlacedResource.Type[],
  matcher: Matcher<E, R>
): Effect.Effect<ImportPlan.Type, E, R> => {
  const { records, recordReferences } = groupPlacedResources(copies)
  return thatThrowsIfAnswersDifferFromInput(matcher)(records, recordReferences.external).pipe(
    Effect.map((matchedRecords) => suggestPlan(matchedRecords, recordReferences))
  )
}

export { planImport }
